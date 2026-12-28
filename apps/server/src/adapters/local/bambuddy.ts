/**
 * A household's Bambuddy for Node (the Bambuddy port): its REST API with the household's key, read only. Requests go
 * through the reading servers' adapter, so the same limits apply: the public internet, or the server's own network when
 * whoever runs this Ferret connected it; no redirects (the key would go with them); answers capped in size and time.
 */
import type { PrinterState } from "@ferret/shared";
import { type Bambuddy, BambuddyError, type BambuddyTarget, ReadingServerError, type ReadingServers } from "../../ports";
import { NodeReadingServers } from "./reading-servers";

const MAX_PICTURE = 8 * 1024 * 1024;
const NOT_IT = "That address didn't answer like Bambuddy (is it Bambuddy's own address?)";

const STATES: Record<string, PrinterState> = { RUNNING: "printing", PREPARE: "preparing", SLICING: "preparing", INIT: "preparing", PAUSE: "paused", FINISH: "finished", FAILED: "failed", IDLE: "idle" };

type Json = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const number = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export class NodeBambuddy implements Bambuddy {
  constructor(private readonly http: ReadingServers = new NodeReadingServers()) {}

  private async ask(target: BambuddyTarget, path: string, opts: { method?: "GET" | "POST"; maxBytes?: number } = {}) {
    let answer;
    try {
      answer = await this.http.request(
        { url: target.url, allowLocal: target.allowLocal },
        { method: opts.method ?? "GET", path: `api/v1/${path}`, headers: { "X-API-Key": target.key }, maxBytes: opts.maxBytes },
      );
    } catch (err) {
      throw err instanceof ReadingServerError ? new BambuddyError(err.message) : err;
    }
    if (answer.status >= 300 && answer.status < 400) throw new BambuddyError("Bambuddy's address redirects somewhere else — use the address it ends up at");
    if (answer.status === 401) throw new BambuddyError("Bambuddy refused the API key — make a new one in Bambuddy (Settings → API keys)");
    if (answer.status === 403) throw new BambuddyError('The API key isn\'t allowed to read that — switch on "Read status" for it in Bambuddy');
    if (answer.status === 404) throw new BambuddyError("Bambuddy doesn't have that (is the address Bambuddy's own?)");
    if (answer.status === 503) throw new BambuddyError("The printer's camera didn't answer — it may be off, or busy");
    if (answer.status >= 400) throw new BambuddyError(`Bambuddy answered ${answer.status}`);
    return answer;
  }

  private async json(target: BambuddyTarget, path: string, method?: "GET" | "POST"): Promise<unknown> {
    const { body: bytes } = await this.ask(target, path, { method });
    try {
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new BambuddyError(NOT_IT);
    }
  }

  private async list(target: BambuddyTarget, path: string) {
    const data = await this.json(target, path);
    if (!Array.isArray(data)) throw new BambuddyError(NOT_IT);
    return data as Json[];
  }

  async printers(target: BambuddyTarget) {
    return (await this.list(target, "printers/")).flatMap((p) => {
      const id = number(p.id);
      return id === null ? [] : [{ id, name: text(p.name) ?? `Printer ${id}`, model: text(p.model) }];
    });
  }

  async spools(target: BambuddyTarget) {
    const [spools, places] = await Promise.all([this.list(target, "inventory/spools"), this.list(target, "inventory/assignments")]);
    const printerOf = new Map(places.map((a) => [number(a.spool_id), number(a.printer_id)]));
    return spools.flatMap((s) => {
      const id = number(s.id);
      const material = text(s.material);
      if (id === null || !material || s.archived_at) return [];
      const full = number(s.label_weight) ?? 1000;
      const rgba = text(s.rgba);
      const tag = text(s.tray_uuid);
      return [
        {
          id,
          tag: tag && !/^0+$/.test(tag) ? tag : null,
          brand: text(s.brand),
          material: [material, text(s.subtype)].filter(Boolean).join(" "),
          color: text(s.color_name),
          colorHex: rgba && /^[0-9a-f]{6}/i.test(rgba) ? `#${rgba.slice(0, 6).toLowerCase()}` : null,
          gramsFull: Math.round(full),
          gramsLeft: Math.max(0, Math.round(full - (number(s.weight_used) ?? 0))),
          printerId: printerOf.get(id) ?? null,
        },
      ];
    });
  }

  async status(target: BambuddyTarget, printerId: number) {
    const s = (await this.json(target, `printers/${printerId}/status`)) as Json;
    if (!s || typeof s !== "object" || !("connected" in s)) throw new BambuddyError(NOT_IT);
    const state: PrinterState = s.connected ? (STATES[String(s.state).toUpperCase()] ?? "unknown") : "offline";
    const busy = state === "printing" || state === "paused" || state === "preparing";
    // Severity 1 stopped it and 2 paused it; the rest are only notices.
    const faults = (Array.isArray(s.hms_errors) ? (s.hms_errors as Json[]) : []).filter((e) => e.severity === 1 || e.severity === 2);
    return {
      state,
      job: text(s.subtask_name) ?? text(s.current_print),
      progress: busy ? number(s.progress) : null,
      minutesLeft: busy ? number(s.remaining_time) : null,
      layer: busy ? number(s.layer_num) : null,
      layers: busy ? number(s.total_layers) : null,
      plateToClear: s.awaiting_plate_clear === true,
      problems: state === "offline" ? [] : faults.map((e) => (text(e.description) ?? `${text(e.full_code) ?? text(e.code) ?? "?"}`).slice(0, 300)),
    };
  }

  async picture(target: BambuddyTarget, printerId: number) {
    // The camera takes a short-lived token of its own, not the key.
    const { token } = (await this.json(target, "printers/camera/stream-token", "POST")) as { token?: unknown };
    if (typeof token !== "string") throw new BambuddyError(NOT_IT);
    const { body: bytes } = await this.ask(target, `printers/${printerId}/camera/snapshot?token=${encodeURIComponent(token)}`, { maxBytes: MAX_PICTURE });
    // What it is by its first bytes, not by what the answer says.
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new BambuddyError("Bambuddy's camera picture wasn't a picture");
    return { bytes, contentType: "image/jpeg" };
  }
}

# 3D printers (Bambuddy)

If you run your Bambu Lab printers with [Bambuddy](https://github.com/maziggy/bambuddy), Ferret can show what each
printer is doing and how much filament is left on every spool, next to the things you own.

Ferret only ever **reads** Bambuddy. It never starts, stops or changes a print, and never changes your spools there.

## Connecting

The household's owner or an admin does this once:

1. **In Bambuddy**, open **Settings → API keys** and make a key just for Ferret. **Read status** is the only permission
   it needs, the camera included. Leave the others off.
2. **In Ferret**, open **Settings → Household → Bambuddy → Connect…** and enter Bambuddy's address (the one Ferret's
   server reaches it at) and the key.
3. If you open Bambuddy at another address in your browser, put that in **Address you open it at**. Ferret's links to
   Bambuddy use it.

Ferret tries the key before saving. It's kept encrypted with your household's key and never shown again.

A Bambuddy on your own network (`http://10.0.0.5:8000`) can only be connected by the
[server admin](../hosting/server-admin).

## Your printers

**3D printers** in the menu lists every printer in Bambuddy: whether it's printing, paused, finished, idle or off, how
far along it is and about how long is left, and what went wrong if it stopped. **Print still on the plate** means
Bambuddy is waiting for you to clear it.

![3D printers: one printing a drawer divider at 62%, with about 47 minutes left, and one finished with the print still on the plate](/screenshots/printers-light.webp){.shot .light-only}
![3D printers: one printing a drawer divider at 62%, with about 47 minutes left, and one finished with the print still on the plate](/screenshots/printers-dark.webp){.shot .dark-only}

- **Show the camera** takes a picture now. Pictures aren't kept, and API keys can't see them.
- **Live video** and **Open Bambuddy** open Bambuddy itself.

Link each printer to the thing it is: tap the one Ferret offers, **Choose a thing…**, or **Add to Ferret** if you
haven't added it yet. The printer's status and camera then show on that thing's page too.

## Filament

Under the printers is every spool Bambuddy knows, with the grams left and the printer it's in. Ferret looks for the
thing each spool is, by its brand, material and colour:

- **It's …** links the spool to that thing. When several spools each match one thing, **Link them** does them together.
- **It's from …** is for a pack: one thing in Ferret, several spools of different colours.
- **Add to Ferret** makes a new thing, in the collection your other linked filament is in.
- **Don't ask** leaves a spool out.

One thing can have several spools, so three black spools can be one entry with a quantity of 3. Its page shows what's
left on each. Spools are checked every 10 minutes, or when you tap **Check now**.

Ferret never changes a quantity or a name because of Bambuddy. When a spool is used up, take it off the count yourself.

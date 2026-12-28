# Grayson Lindsey — Visual Portfolio

A minimalist, photo-focused portfolio for Grayson Lindsey in Charlottesville, Virginia. A static site at <https://graysonlindsey.com>, with its own small photo editor.

## Add or remove photos

1. Visit <https://graysonlindsey.com/admin/> and enter the editor password. The browser stays signed in for 30 days.
2. **Add photos**, type a short description for each, reorder with the arrows, or remove with **×**.
3. Click **Save**. The site updates within a minute.

Photos are resized to at most 2200 px and saved as JPEG, with a smaller copy for the gallery. Use Safari to add HEIC files. Removing a photo takes it off the site, but the file stays in storage.

## Hosting

A Cloudflare Worker (`worker/index.js`) serves the site. Code and design come from this repository; photos and the photo list are stored in Workers KV. Deploy code changes with `npx wrangler deploy` (pushing to GitHub alone changes nothing on the site).

Set or change the password with `npx wrangler secret put ADMIN_PASSWORD`. Use a long, unique one. Changing it signs every device out.

`content/photos.json` and `images/` hold the photos as they were before the move to KV; editing them does not change the site (except `images/share.jpg`, the link preview).

## Personalize

Update the short bio and contact details in `index.html`.

## The scroll film

`film.js` draws the opening live from the photo list: a dark room where the photos hang as prints. The first photo opens the site behind the name, the camera stops at the first six and ends inside the sixth, and the next ten hang in the background. Reorder photos in the editor to change it.

## Develop

`node --test` checks the Worker. To run the site locally, put `ADMIN_PASSWORD=...` in `.dev.vars`, then `npx wrangler dev --local-upstream localhost:8787`.

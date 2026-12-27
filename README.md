# Grayson Lindsey — Visual Portfolio

A minimalist, photo-focused portfolio for Grayson Lindsey in Charlottesville, Virginia. A static site at <https://graysonlindsey.com>, with its own small photo editor.

## Add or remove photos

1. Visit <https://graysonlindsey.com/admin/> and sign in with a GitHub token limited to this repository, with **Contents: Read and write**. The browser remembers it. Only sign in on a device you trust.
2. **Add photos**, type a short description for each, reorder with the arrows, or remove with **×**. The first photo is shown large at the head of the page.
3. Click **Save**. The site updates within a few minutes.

Photos are resized to at most 2200 px and saved as JPEG in `images/web/`. Use Safari to add HEIC files. Removing a photo takes it off the site, but its file stays in the repository.

The admin page is a public URL, but only someone with write access to this repository can save. Never add tokens to the repository or share them.

## Personalize

Update the short bio and contact details in `index.html`. The gallery list is stored in `content/photos.json`. `images/uploads/` holds the original full-size files of the first photos; the site doesn't use it.

The editor is plain HTML and JavaScript in `admin/`. It commits to this repository's `main` branch.

## Hosting

GitHub Pages builds the site. A Cloudflare Worker (`worker/index.js`) serves it on graysonlindsey.com. Changes to the Worker itself are deployed with `wrangler deploy`.

# Mad Mallard Form Verifier

[![Node.js](https://img.shields.io/badge/Node.js-runtime-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/) [![Playwright](https://img.shields.io/badge/Playwright-1.65.2-2EAD33)](https://playwright.dev/) [![Docker Compose](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)](compose.yml)

[![Browser verification](https://github.com/drakeg/madmallard-form-verifier/actions/workflows/verification.yml/badge.svg)](https://github.com/drakeg/madmallard-form-verifier/actions/workflows/verification.yml) [![License](https://img.shields.io/github/license/drakeg/madmallard-form-verifier)](LICENSE) [![Issues](https://img.shields.io/github/issues/drakeg/madmallard-form-verifier)](https://github.com/drakeg/madmallard-form-verifier/issues) [![Pull requests](https://img.shields.io/github/issues-pr/drakeg/madmallard-form-verifier)](https://github.com/drakeg/madmallard-form-verifier/pulls)

A synthetic demo for agencies that maintain lead-generation sites. Two forms can show the same confirmation while only one produces a matching receipt.

## Review a sample report

Open the [Browser verification runs on `main`](https://github.com/drakeg/madmallard-form-verifier/actions/workflows/verification.yml?query=branch%3Amain), choose a successful run, and download **synthetic-delivery-evidence** from its Artifacts section while signed in to GitHub. Unzip it and open `report.pdf`, or open `report.html` for the same report in a browser. To generate a fresh sample, open **Browser verification** in GitHub Actions and select **Run workflow** on `main` if you have repository write access. You can also use the verification command below.

The sample shows a confirmed desktop receipt, an accepted mobile request with unverified delivery, and a missing-field submission blocked by the browser. The results are from a synthetic form and demo receipt store.

## Run the demo

```sh
docker compose up --build -d demo
```

Open http://localhost:8098. Leave the synthetic email in place, submit, then select **Check this receipt** to verify delivery. Repeat with **Suppress receipt** to see how an accepted request can still have unverified delivery. The **Verify delivery** panel also accepts a test ID from an earlier submission. Devices on the same network can open `http://<docker-host-lan-ip>:8098`. Use `DEMO_PORT` to change the host port or `DEMO_BIND=127.0.0.1` to restrict access to the Docker host. The demo uses a lightweight Node.js image. The browser verification service uses the Playwright image. Receipts are held in memory and reset when the server restarts.

## Run the repeatable verification

```sh
mkdir -p evidence
DEMO_UID=$(id -u) DEMO_GID=$(id -g) docker compose run --build --rm verify
```

Open `evidence/report.html` for a single file with embedded screenshots. Open `evidence/report.pdf` for a ready-to-share PDF generated from the same report. The Markdown report and individual PNGs are also in `evidence/`. The script starts its own isolated synthetic server and attempts two valid submissions. The desktop case confirms a matching record. The mobile case deliberately drops delivery. The missing-field case checks that the browser blocks the POST. On a Node.js host you can also run `npm ci`, `npx playwright install chromium`, and `npm test`.

## Owner administration

Open `/admin` on the running demo. For the first setup, obtain the one-time code from `docker compose logs demo`, then choose a username and a password of at least 12 characters. Setup closes once the owner exists. The account and session hashes are stored in SQLite in the named `owner-data` volume. Back up this volume and keep setup logs private.

The owner page supports sign-in, sign-out, and editing the installation’s brand. Save changes to apply them immediately and persist them across restarts. Use **Download report branding profile** to export the same settings as JSON. Place the exported file alongside Compose and use the existing brand-file option for report generation. Existing deployments retain their file profile until an owner saves a database override. Use a trusted LAN for HTTP testing. For deployment behind an HTTPS reverse proxy, preserve the external Host header and set `ADMIN_SECURE_COOKIE=1` in the Compose environment. Use the persistent Node/Docker service for owner administration.

## White-label configuration

Use the owner administration GUI to edit the running demo's name, colors and support email, and upload PNG files directly as the logo and favicon. Leave the file inputs blank to keep their current images, or select the removal options to clear the logo or use it as the favicon. The standalone runner can use the exported profile. You can also edit a copy of `brand.json` for initial deployment. The default is Form Verifier with a small Mad Mallard Solutions footer credit. The report title and all browser screenshots use the configured name; HTML and PDF also use the primary color. Choose dark six-digit hex colors with at least 4.5:1 contrast against white.

Optional profile fields:

- `logo` and `favicon`: PNG data URLs (up to 256 KiB decoded, at most 1024 × 1024 pixels). If the favicon is omitted, use the logo. The logo appears in the app, screenshots, HTML and PDF reports. Encode a local PNG using `node -e "console.log('data:image/png;base64,'+require('fs').readFileSync('logo.png').toString('base64'))"` and paste the output into the JSON field.
- `supportEmail`: a plain support email address displayed in the app footer and reports.

Use `BRAND_FILE=./customer-brand.json` before both Compose commands to load a custom profile. Restart the demo after modifying the file. Keep the license and upstream notices in distributed packages.

## Agency pilot

The pricing hypothesis is $249 for one authorized form and destination, three agreed cases and one retest. See [pilot scope and report template](PILOT.md). Pilot demand and pricing remain unvalidated. A generic browser QA check can establish what the user sees. This service also asks the agency to verify the matching destination record.

The project code is MIT. Playwright and its browser image are obtained separately through their upstream distributions. See the [Playwright Docker documentation](https://playwright.dev/docs/docker).

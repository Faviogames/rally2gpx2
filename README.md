# rally2gpx
Take rally stages and export them to GPX

```
$ docker run --rm -it --init --cap-add=SYS_ADMIN -v ./data:/app/data crazyfacka/rally2gpx https://www.rally-maps.com/Rally-de-Portugal-2019

=====================================================================

Downloading and parsing data from 'https://www.rally-maps.com/Rally-de-Portugal-2019'
Found 16 tracks
? What stage do you wish to generate the GPX (Use arrow keys)
❯ Shakedown (Paredes)
  SS 8+11 - Vieira do Minho
  Service Park (Exponor)
  SS 1+4 - Lousã
  SS 15+18 - Fafe
  SS 16 - Luílhas
  Ceremonial Finish (Matosinhos)
(Move up and down to reveal more choices)

=====================================================================

Downloading and parsing data from 'https://www.rally-maps.com/Rally-de-Portugal-2019'
Found 16 tracks
? What stage do you wish to generate the GPX SS 15+18 - Fafe
? Output GPX filename (fafe.gpx)

=====================================================================

Downloading and parsing data from 'https://www.rally-maps.com/Rally-de-Portugal-2019'
Found 16 tracks
? What stage do you wish to generate the GPX SS 15+18 - Fafe
? Output GPX filename fafe.gpx
fafe.gpx has been saved
```

## Build

You can use docker for that.

```
$ docker build -t <image_name> .
```

The image runs patchright's Chromium as root, so `PUPPETEER_ARGS` defaults to `--no-sandbox`. To use other Chromium flags, override it at build time with a comma-separated list, keeping `--no-sandbox`.

```
$ docker build --build-arg PUPPETEER_ARGS=--no-sandbox,--disable-gpu -t <image_name> .
```

## Run

As seen above in the description.
You have a Docker image available @ https://hub.docker.com/r/crazyfacka/rally2gpx

## Run locally

You can also run it without docker. It requires Node.js 22.12 or newer, and `npm install` downloads the Chromium build used by patchright.

```
$ npm install --omit=dev
$ node index.js https://www.rally-maps.com/Rally-de-Portugal-2019
```

The GPX files are saved to `./data`. Extra Chromium flags can be passed as a comma-separated list in `PUPPETEER_ARGS`.

```
$ PUPPETEER_ARGS=--no-sandbox,--disable-gpu node index.js https://www.rally-maps.com/Rally-de-Portugal-2019
```

## Bot detection (SafeLine WAF)

rally-maps.com is protected by SafeLine WAF, which serves a "Confirm You Are
Human" challenge that flags automated browsers as `Debugging Detected`. To get
past it this tool:

- Uses [patchright](https://github.com/Kaliiiiiiiiii-Vinyzu/patchright) (a
  patched Playwright) instead of Puppeteer, so the challenge's devtools-detector
  does not trip, and lets the challenge **auto-resolve** (it must not be clicked).
- Runs a real Chromium and strips the `HeadlessChrome` user-agent marker so the
  WAF fingerprint score stays below its challenge threshold.
- Reads the stage data (`window.sl.leaflet.data.storage.stages`) from the page's
  **main world** through a CDP session, since patchright's `page.evaluate` runs
  in an isolated world that cannot see the site's globals.

If a run is challenged harder (e.g. after many rapid requests from one IP), run
it with a visible browser window and let it settle:

```
$ RALLY2GPX_HEADED=1 node index.js https://www.rally-maps.com/Rally-de-Portugal-2019
```
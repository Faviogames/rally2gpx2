const fs = require('fs');
const path = require('path');
const { chromium } = require('patchright');
const inquirer = require('inquirer').default;
const { buildGPX, BaseBuilder } = require('gpx-builder');
const { Point, Metadata, Person } = BaseBuilder.MODELS;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* AUX FUNCTIONS */

const showHelp = function () {
  console.log(`Usage: node ${path.basename(__filename)} URL`);
};

const stagePicker = function (stages) {
  return new Promise((resolve) => {
    inquirer.prompt([
      {
        type: 'checkbox',
        name: 'stage',
        message: 'What stage do you wish to generate the GPX',
        choices: stages,
        default: -1
      }
    ]).then((answers) => resolve({ stages: stages, selected: answers.stage }));
  });
};

// Centroid of a polygon ring, used for stages that only have an area (service
// parks, ceremonial start/finish) instead of a route line.
function getPolygonCentroid (coords) {
  let area = 0;
  let x = 0;
  let y = 0;

  const points = coords.map((p) => ({ x: p[0], y: p[1] }));
  const len = points.length;

  for (let i = 0; i < len - 1; i++) {
    const p1 = points[i];
    const p2 = points[i + 1];
    const a = p1.x * p2.y - p2.x * p1.y;
    area += a;
    x += (p1.x + p2.x) * a;
    y += (p1.y + p2.y) * a;
  }

  area /= 2;
  x /= (6 * area);
  y /= (6 * area);

  return [x, y];
}

// The site stores each stage as a list of geometries with no fixed order.
// Prefer the route line (SL/PL) and only fall back to a polygon centroid (PG)
// when there is no line. Coordinates come as [lon, lat].
function flattenStages (rawStages) {
  return rawStages.map(function (curStage, i) {
    const stage = {
      value: i,
      name: curStage.fullName,
      short: curStage.name,
      coordinates: []
    };

    const geometries = Array.isArray(curStage.geometries) ? curStage.geometries : [];
    const line = geometries.find((g) => (g.type === 'SL' || g.type === 'PL') && g.coordinates);
    const polygon = geometries.findLast((g) => g.type === 'PG' && g.coordinates && g.coordinates[0]);

    if (line) {
      stage.coordinates = line.coordinates;
    } else if (polygon) {
      stage.coordinates = [getPolygonCentroid(polygon.coordinates[0])];
    }

    return stage;
  });
}

function buildStageGpx (stage) {
  const gpxData = new BaseBuilder().setMetadata(new Metadata({
    name: stage.short ? stage.short : stage.name,
    desc: `WRC track extracted for stage ${stage.name}`,
    author: new Person({ name: 'crazyfacka' })
  }));

  if (stage.coordinates.length === 1) {
    gpxData.setWayPoints([new Point(stage.coordinates[0][1], stage.coordinates[0][0])]); // Polygons
  } else {
    const points = [];
    for (let i = 0; i < stage.coordinates.length; i++) {
      points.push(new Point(stage.coordinates[i][1], stage.coordinates[i][0]));
    }
    gpxData.setSegmentPoints(points);
  }

  return buildGPX(gpxData.toObject());
}

const generateGPX = function (selection) {
  const stages = selection.stages.filter((value) => selection.selected.includes(value.value));

  function processNextStage () {
    if (stages.length === 0) {
      return Promise.resolve();
    }
    const stage = stages.shift();
    const base = (stage.short ? stage.short : stage.name).toLowerCase().replace(/ /gi, '_');

    return inquirer.prompt([
      {
        type: 'input',
        name: 'filename',
        message: 'Output GPX filename',
        default: `${base}.gpx`,
        filter: (input) => {
          const cleaned = input.toLowerCase().replace(/ /gi, '_');
          return cleaned.slice(-4) === '.gpx' ? cleaned : `${cleaned}.gpx`;
        }
      }
    ]).then((answers) => {
      const dir = './data';
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir);
      }
      fs.writeFileSync(path.join(dir, answers.filename), buildStageGpx(stage), 'utf8');
      console.log(`${answers.filename} has been saved`);
    })
      .then(() => processNextStage());
  }

  return processNextStage();
};

/* THE MACHINE */

// SafeLine WAF auto-solves the "Confirm you are human" challenge only when the
// browser looks real enough (score < 60). We must NOT touch the page with
// main-world Runtime.enable while the challenge is up, or its devtools-detector
// flags it as "Debugging Detected". Polling the shared DOM from patchright's
// isolated world is safe.
async function waitForWafPassed (page, timeout = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const ok = await page.evaluate(
      () => !!document.title && document.title.length > 3 && !document.querySelector('#sl-check')
    ).catch(() => false);
    if (ok) return true;
    await sleep(500);
  }
  return false;
}

async function dismissConsent (page) {
  try {
    await page.waitForFunction('!!document.querySelector(".fc-cta-consent")', null, { timeout: 4000 });
    await page.evaluate(() => { const e = document.querySelector('.fc-cta-consent'); if (e) e.click(); });
  } catch (e) { /* no funding-choices banner */ }

  try {
    await page.waitForFunction(
      '!!Array.from(document.querySelectorAll(".cm__btn")).find(function(x){return /accept all/i.test(x.textContent)})',
      null,
      { timeout: 4000 }
    );
    await page.evaluate(() => {
      const b = Array.from(document.querySelectorAll('.cm__btn')).find((x) => /accept all/i.test(x.textContent));
      if (b) b.click();
    });
  } catch (e) { /* no cookie-script banner */ }

  await sleep(2000);
}

async function scrapePage (url) {
  const args = process.env.PUPPETEER_ARGS
    ? process.env.PUPPETEER_ARGS.split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  const headless = !process.env.RALLY2GPX_HEADED;

  const browser = await chromium.launch({ headless, args });
  try {
    // Read the browser's real UA and strip the "Headless" marker so the WAF
    // score stays low, while keeping platform/version tokens consistent.
    const probe = await browser.newPage();
    const rawUA = await probe.evaluate(() => navigator.userAgent).catch(() => '');
    await probe.context().close();
    const userAgent = rawUA.replace(/HeadlessChrome/g, 'Chrome');

    const context = await browser.newContext({
      viewport: { width: 1080, height: 1024 },
      ...(userAgent ? { userAgent } : {})
    });
    const page = await context.newPage();

    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });

    const passed = await waitForWafPassed(page);
    if (!passed) {
      throw new Error('Could not pass the SafeLine WAF challenge (bot detection). Retry, or run headed with RALLY2GPX_HEADED=1.');
    }

    await dismissConsent(page);

    // The site exposes stage data as window.sl.leaflet.data.storage.stages in
    // the MAIN world. patchright runs page.evaluate in an isolated world that
    // cannot see it, so read it through a raw CDP session (safe now that the
    // WAF challenge page is gone).
    const cdp = await context.newCDPSession(page);
    await cdp.send('Runtime.enable');
    const mainEval = async (expression) => {
      const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true });
      if (r.exceptionDetails) {
        throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
      }
      return r.result.value;
    };

    let count = 0;
    for (let i = 0; i < 40; i++) {
      count = await mainEval('window.sl?.leaflet?.data?.storage?.stages?.length ?? 0').catch(() => 0);
      if (count > 0) break;
      await sleep(1000);
    }
    if (!count) {
      throw new Error('Stage data did not load (window.sl.leaflet.data.storage.stages is empty).');
    }

    const rawJson = await mainEval(
      'JSON.stringify((window.sl.leaflet.data.storage.stages||[]).map(function(s){' +
      'return {fullName:s.fullName,name:s.name,geometries:(s.geometries||[]).map(function(g){' +
      'return {type:g.type,coordinates:g.geometry?g.geometry.coordinates:null}})}}))'
    );
    const raw = JSON.parse(rawJson);

    await cdp.detach().catch(() => {});
    return flattenStages(raw);
  } finally {
    await browser.close();
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length !== 1) {
    showHelp();
    process.exit(1);
  }

  console.log(`Downloading and parsing data from '${args[0]}'`);

  scrapePage(args[0])
    .then((stages) => {
      console.log(`Found ${stages.length} tracks`);
      return stagePicker(stages);
    })
    .then((stage) => generateGPX(stage))
    .catch((err) => {
      console.error('An error occurred:', (err && err.message) || err);
      process.exit(1);
    });
}

module.exports = { scrapePage, flattenStages, getPolygonCentroid, buildStageGpx };

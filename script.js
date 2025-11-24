/* script.js
  Bubble visualization driven from a published Google Sheet CSV.
  INSTRUCTIONS:
    - Replace SHEET_CSV_URL with your published Google Sheet CSV URL (see README.txt)
    - Open index.html in a browser (PC or TV) with internet access
    - The page will fetch the CSV and refresh every REFRESH_INTERVAL_SECONDS
*/

/* ===== CONFIG ===== */
const SHEET_CSV_URL = "https://docs.google.com/spreadsheets/d/e/2PACX-1vShooe7GP1m28J5Z79HPjC8N8UKjTmhhGYJkXWvfvNwCce6cXK1SaJFtYJQB3EPh8LhRGO3CZPED3Tt/pub?output=csv"; // <-- Put your published CSV "output=csv" URL here
const REFRESH_INTERVAL_SECONDS = 8; // auto-refresh data every N seconds
const MIN_BUBBLE = 36;   // base radius
const PER_KILL_SIZE = 18; // extra radius per kill
const MAX_RADIUS = 220;  // cap radius so bubbles don't become insane
const LABEL_FONT = "18px system-ui, Arial, sans-serif";

/* ===== Utilities to parse CSV (simple) ===== */
async function fetchCsv(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error("Impossible de charger le CSV: " + r.status);
  const txt = await r.text();
  return parseCsv(txt);
}

function parseCsv(text) {
  // naive CSV parser: split lines, split by comma; handles simple cases
  const lines = text.split(/\\r?\\n/).filter(l => l.trim().length > 0);
  if (lines.length === 0) return [];
  const header = lines[0].split(/,|;/).map(h => h.replace(/^\"|\"$/g,"").trim());
  const rows = [];
  for (let i=1;i<lines.length;i++){
    const cols = lines[i].split(/,|;/).map(c => c.replace(/^\"|\"$/g,"").trim());
    const obj = {};
    for (let j=0;j<header.length;j++){
      obj[header[j]] = cols[j] || "";
    }
    rows.push(obj);
  }
  return rows;
}

/* ===== matter.js setup and bubble logic ===== */
let Engine = Matter.Engine,
    Render = Matter.Render,
    Runner = Matter.Runner,
    Bodies = Matter.Bodies,
    World = Matter.World,
    Body = Matter.Body,
    Composite = Matter.Composite,
    Events = Matter.Events;

let engine, render, runner, canvas, world;
let bubblesByName = {};
let currentPlayers = [];

function resizeCanvas() {
  if (!render) return;
  const w = window.innerWidth;
  const h = window.innerHeight;
  render.canvas.width = w;
  render.canvas.height = h;
  render.options.width = w;
  render.options.height = h;
  if (world && world._walls) {
    const walls = world._walls;
    Matter.Body.setPosition(walls.top, {x:w/2,y:-30/2});
    Matter.Body.setPosition(walls.bottom, {x:w/2,y:h+30/2});
    Matter.Body.setPosition(walls.left, {x:-30/2,y:h/2});
    Matter.Body.setPosition(walls.right, {x:w+30/2,y:h/2});
  }
}

function createEngine() {
  canvas = document.getElementById("canvas");
  engine = Engine.create();
  world = engine.world;
  world.gravity.y = 0; // no gravity

  render = Render.create({
    canvas: canvas,
    engine: engine,
    options: {
      width: window.innerWidth,
      height: window.innerHeight,
      wireframes: false,
      background: 'transparent',
      showAngleIndicator: false
    }
  });
  Render.run(render);
  runner = Runner.create();
  Runner.run(runner, engine);

  // walls for bounce
  const top = Bodies.rectangle(window.innerWidth/2, -15, window.innerWidth, 30, { isStatic:true });
  const bottom = Bodies.rectangle(window.innerWidth/2, window.innerHeight+15, window.innerWidth, 30, { isStatic:true });
  const left = Bodies.rectangle(-15, window.innerHeight/2, 30, window.innerHeight, { isStatic:true });
  const right = Bodies.rectangle(window.innerWidth+15, window.innerHeight/2, 30, window.innerHeight, { isStatic:true });
  world._walls = {top,bottom,left,right};
  World.add(world, [top,bottom,left,right]);

  // small continuous push so bubbles drift
  Events.on(engine, 'beforeUpdate', function(event) {
    Composite.allBodies(world).forEach(body => {
      if (body.isStatic) return;
      // gentle random nudge
      const forceScale = 0.00008;
      const fx = (Math.random()-0.5) * forceScale * body.mass;
      const fy = (Math.random()-0.5) * forceScale * body.mass;
      Body.applyForce(body, body.position, {x:fx, y:fy});
    });
  });

  // custom rendering of labels on top of matter render
  Events.on(render, 'afterRender', function() {
    const ctx = render.canvas.getContext('2d');
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const name in bubblesByName) {
      const b = bubblesByName[name];
      if (!b || b.isSleeping) continue;
      const pos = b.position;
      // draw label with wrap
      const label = b.label || '';
      ctx.font = LABEL_FONT;
      ctx.fillStyle = 'white';
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.lineWidth = 5;
      ctx.strokeText(label, pos.x, pos.y - (b.circleRadius*0.14));
      ctx.fillText(label, pos.x, pos.y - (b.circleRadius*0.14));
    }
    ctx.restore();
  });

  window.addEventListener('resize', function() {
    resizeCanvas();
  });
}

function updateBubblesFromPlayers(players) {
  // players: [{Nom: 'Damien', Kills:'3', ...}]
  const map = {};
  players.forEach(p => {
    const name = (p.Nom || p.Name || p.name || '').trim();
    const kills = parseInt(p.Kills || p.kills || p.KILL || p['Nombre de kills'] || 0) || 0;
    if (!name) return;
    map[name] = {name, kills};
  });

  // Remove bubbles for players no longer present
  for (const existing in bubblesByName) {
    if (!map[existing]) {
      try { World.remove(world, bubblesByName[existing]); } catch(e){}
      delete bubblesByName[existing];
    }
  }

  // Add or update bubbles
  Object.values(map).forEach(p => {
    const name = p.name;
    const targetRadius = Math.min(MAX_RADIUS, MIN_BUBBLE + p.kills * PER_KILL_SIZE);
    if (bubblesByName[name]) {
      const body = bubblesByName[name];
      if (Math.abs(body.circleRadius - targetRadius) > 1) {
        const scale = targetRadius / body.circleRadius;
        Matter.Body.scale(body, scale, scale);
        body.circleRadius = targetRadius;
      }
      body.label = name;
    } else {
      const x = Math.random() * window.innerWidth * 0.8 + window.innerWidth*0.1;
      const y = Math.random() * window.innerHeight * 0.8 + window.innerHeight*0.1;
      const radius = targetRadius;
      const body = Bodies.circle(x, y, radius, {
        restitution: 0.98,
        frictionAir: 0.01,
        density: 0.001 + Math.min(0.01, radius/6000),
        render: {
          fillStyle: randomColorForName(name),
          strokeStyle: 'rgba(255,255,255,0.12)',
          lineWidth: 3
        }
      });
      body.label = name;
      body.circleRadius = radius;
      Body.setVelocity(body, {x:(Math.random()-0.5)*6, y:(Math.random()-0.5)*6});
      World.add(world, body);
      bubblesByName[name] = body;
    }
  });

  currentPlayers = Object.keys(map);
}

// pick a pleasant color per name (hash)
function randomColorForName(name) {
  let hash = 0;
  for (let i=0;i<name.length;i++) hash = name.charCodeAt(i) + ((hash<<5)-hash);
  const hue = Math.abs(hash) % 360;
  const sat = 65;
  const light = 55;
  return `hsl(${hue} ${sat}% ${light}%)`;
}

// Initializer
async function start() {
  createEngine();
  if (!SHEET_CSV_URL || SHEET_CSV_URL.includes("REPLACE_WITH")) {
    // create demo players if no sheet provided
    const demo = [
      {Nom:"Damien",Kills:"3"},
      {Nom:"Chloé",Kills:"1"},
      {Nom:"Alex",Kills:"0"},
      {Nom:"Léa",Kills:"2"},
      {Nom:"Hugo",Kills:"0"},
      {Nom:"Sarah",Kills:"1"}
    ];
    updateBubblesFromPlayers(demo);
    return;
  }

  async function fetchAndUpdate(){
    try {
      const rows = await fetchCsv(SHEET_CSV_URL);
      const normalized = rows.map(r => {
        const out = {};
        for (const k in r) {
          const kk = k.trim().toLowerCase();
          out[k] = r[k];
          if (kk.includes('nom') || kk.includes('name') || kk.includes('prenom')) out.Nom = r[k];
          if (kk.includes('kill') || kk.includes('kills') || kk.includes('nombre')) out.Kills = r[k];
          if (kk.includes('tu') && kk.includes('par')) out['Tué par'] = r[k];
        }
        return out;
      });

      if (!normalized[0] || normalized[0].Kills === undefined) {
        const counts = {};
        normalized.forEach(row => {
          const who = (row['Tué par'] || '').trim();
          if (!who) return;
          counts[who] = (counts[who]||0) + 1;
        });
        normalized.forEach(row => row.Kills = counts[row.Nom] || 0);
      }

      updateBubblesFromPlayers(normalized);
    } catch (err) {
      console.error("Erreur pendant fetch/update:", err);
    }
  }

  await fetchAndUpdate();
  setInterval(fetchAndUpdate, REFRESH_INTERVAL_SECONDS * 1000);
}

start();

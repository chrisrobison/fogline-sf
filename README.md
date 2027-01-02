# Fogline SF

An open-world driving caper on San Francisco's real street map, at half scale. Raw WebGL 2, native ES modules, and a small PHP + SQLite REST API.

**No libraries, no build step.** The code you read is the code that runs. Models, facades, sound and music are generated in code, with one photo texture for the asphalt; the streets and most real buildings come from the city's own public data, with tower shapes from OpenStreetMap.

**Play it: https://chrisrobison.github.io/fogline-sf/**

## Run it

    php -S localhost:8000 -t public dev-router.php

Open http://localhost:8000. You need PHP 8.1 or newer with `pdo_sqlite`, and a browser with WebGL 2. The database creates itself in `storage/` on first use.

## Play together

    node server/server.mjs

Open http://localhost:8080 and pick **Play together**. Everyone who opens that address shares one city, up to eight. You need Node 22 or newer and nothing else. It takes about 300 MB of memory and needs a process that stays running, so GitHub Pages and PHP hosting cannot do it on their own.

- The story is shared: any of you can move it on, and everyone in it is paid. Cash, weapons, your wanted level, races and taxi fares are your own.
- You can shoot, ram and carjack each other. `FOGLINE_PVP=0` turns that off.
- The server runs the whole game and browsers only send key presses, so a browser cannot give itself money or move where it likes.
- Progress is kept in `storage/world.json`. Each browser holds a secret that finds its own record again. Back up by copying the file.
- Shared race times stay in that city. They do not go on the PHP leaderboards.
- Aim is not corrected for lag, so lead a moving target slightly.

With Apache and PHP you do not have to start it yourself. `public/.htaccess` sends `mp.json` to PHP, which starts the server on 127.0.0.1:8090 if it is not running, and passes the WebSocket on to it. It needs `mod_rewrite`, `mod_proxy_http` and `mod_proxy_wstunnel`, and `storage/` writable by PHP. Output goes to `storage/node.log`. The server stays up until it is stopped or the machine or PHP-FPM restarts; after changing its code, stop it and the next visit starts the new one. `FOGLINE_NODE` names the Node to use. To change the port, set `FOGLINE_PORT` for PHP and edit `public/.htaccess` to match.

Other settings: `PORT`, `HOST`, `FOGLINE_PLAYERS`, `FOGLINE_WORLD`. To put it behind nginx next to the PHP site, so that the button appears there (use https and keep the `Host` header, which the server checks):

    location = /mp.json { proxy_pass http://127.0.0.1:8080; }
    location = /ws {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 1h;
    }

A page hosted elsewhere, such as the GitHub Pages copy, can join with `?server=wss://your.host/ws` if the server is started with `FOGLINE_ORIGINS=https://that.page`.

## Single player hosting

The `public/` folder also works on any static host. Without PHP the game saves in the browser and hides nothing but the shared leaderboards.

## Deploy

Point the web server at `public/`. Keep `api/` and `storage/` outside it, and make `storage/` writable by PHP.

- **Apache**: nothing to configure if `AllowOverride` permits `.htaccess` (needs `mod_rewrite` and `mod_setenvif`).
- **nginx**:

      root /srv/fogline/public;
      location /api/ {
          rewrite ^ /api/index.php break;
          include fastcgi_params;
          fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;
          fastcgi_pass unix:/run/php/php8.2-fpm.sock;
      }

Set `FOGLINE_DB` to keep the database somewhere else. Back up by copying that file (use `sqlite3 fogline.sqlite ".backup copy.sqlite"` while live).

- **GitHub Pages**: `.github/workflows/pages.yml` copies `public/` there on every push to `main`. Pages has no PHP, so that copy saves in the browser and has no shared leaderboards.

## Test

    php tests/api.php        # API, end to end, on a throwaway database
    node tests/world.mjs     # street network and data files
    node tests/sim.mjs       # the game rules, with one player and two
    node tests/server.mjs    # the shared city, over real sockets

## Where things are

    public/index.html, css/     page, menu, HUD
    public/data/city.json       coast, hills, neighborhoods, parks, bridges
    public/data/streets.json    every street, made by tools/build-streets.mjs
    public/data/missions.json   story, races
    public/data/places.json     shops, hospitals, collectibles
    public/js/
      atlas.js      data files -> terrain and road graph       pure, no DOM
      routes.js     shortest drives, for the GPS and the police  pure, no DOM
      city.js       fills blocks with buildings, trees, lamps  pure, no DOM
      landmarks.js  bridges, towers, piers
      meshes.js     vehicles, people parts, trees; CARS table holds all handling numbers
      gl.js, shaders.js, render.js   the renderer
      game.js       owns the world and steps it, for any number of players
      net.js        a browser's copy of a shared city: prediction and smoothing
      protocol.js   what browser and server say to each other        pure, no DOM
      fx.js         particles and bangs; the server only records them
      props.js      trees, lamps and signals you can knock down; POST table holds their strength
      vehicle.js, people.js, player.js, population.js, police.js, missions.js
      input.js, audio.js, hud.js, store.js, main.js
    public/data/trees.json      the city's street trees, made by tools/build-trees.mjs
    public/textures/asphalt.jpg from Poly Haven's "Worn Asphalt" (CC0), reduced to grey
    public/data/buildings*.json real downtown outlines, made by tools/build-buildings.mjs
    server/                     the shared city: server.mjs, room.mjs (the game), ws.mjs
    tools/build-streets.mjs     city data -> streets.json; only for refreshing the map
    public/api/index.php        front controller, three lines
    api/core/                   Router, Http, Db, Auth
    api/routes/                 one file per resource

## The API

The first path segment picks a file: `/api/scores/bridge` includes `api/routes/scores.php`, which returns an array of handlers. The router matches the rest of the path against it. **To add an endpoint, add a file:**

```php
<?php // api/routes/weather.php  ->  GET /api/weather/{zone}
return [
    'GET /{zone}' => fn (Request $req, string $zone): array => ['zone' => $zone, 'fog' => true],
];
```

Return an array for a 200, a `Response` for anything else, or throw `HttpError(404, 'Reason')`. Names are limited to `a-z 0-9 -`, so a request can never reach a file outside `routes/`.

| Method and path | Does |
|---|---|
| `GET /api/health` | Is the API up |
| `POST /api/players` | New anonymous player; returns the token once |
| `GET, PATCH, DELETE /api/players/me` | Read, rename, erase yourself |
| `GET /api/saves` | List your saves |
| `GET, PUT, DELETE /api/saves/{slot}` | One save |
| `GET /api/scores/{race}?limit=10` | Leaderboard |
| `POST /api/scores` | Submit `{"board": "bridge", "ms": 91234}` |

Send the token as `Authorization: Bearer ...`. Errors are `application/problem+json`. Schema changes go at the end of `MIGRATIONS` in `api/core/Db.php`; existing entries are never edited.

Race times come from the browser, so a determined cheat can post a fake one. The server only rejects impossible times. Fixing that means replaying races on the server, which is not worth it here.

## Changing the city

Coordinates are ten-thousandths of a degree: `[7955, 3928]` is 37.7955 N, 122.3928 W, and the second number grows west. So you can read positions straight off any map.

- `hills`: name, position, real height in metres, radius in metres.
- `bridges`: name, points, and deck heights in metres. The Golden Gate Bridge and Vista Point are here because the city's file stops at the county line.

Horizontal distances are half of real life (`scale`) and heights 0.72 (`height`), so hills are nearly half again as steep. Run `node tests/world.mjs` after an edit.

### Streets

`trees.json` is made from DataSF's [Street Tree Inventory](https://data.sf.gov/d/tkzw-k3nq) (San Francisco Public Works, public domain, PDDL). It records species and trunk diameter but not height, which the game estimates from the two. To refresh it, export the dataset as CSV and run `node tools/build-trees.mjs <file.csv>`.

The asphalt is [Worn Asphalt](https://polyhaven.com/a/worn_asphalt) from Poly Haven, public domain (CC0).

`streets.json` is made from DataSF's [Streets: Active and Retired](https://data.sfgov.org/d/3psu-pn9h), which the city has dedicated to the public domain (PDDL). To refresh it, export that dataset as CSV and run:

    node tools/build-streets.mjs path/to/export.csv

The game never needs the CSV or the script. The script keeps names, one-way directions and road classes, merges divided roads into one, and guesses widths, which the data does not include. Freeway heights are not in the data either: `raiseDecks` in `atlas.js` works them out. The row format is described in the `_readme` field of the file itself.

### Buildings

Between Van Ness and the Bay, buildings wide enough to survive half scale use their real outlines and heights. Smaller ones are generated at a playable size, with heights taken from the real buildings nearby. Everywhere else is generated.

- `buildings.json`: DataSF [Building Footprints](https://data.sfgov.org/d/ynuv-fyni), public domain (PDDL). The outlines date from about 2010.
- `buildings-osm.json`: newer and more detailed towers from OpenStreetMap, by way of [Overture Maps](https://docs.overturemaps.org/guides/buildings).

`tools/build-buildings.mjs` lists the downloads it needs at the top. It pushes each block back from our streets, which are wider than half scale, so run it again if `streets.json` changes. To cover more of the city, widen `AREA`.

A mission is a list of steps: `talk`, `goto`, `enter`, `destroy`, `collect`, `wanted`, `lose`, `weather`. New step types go in `missions.js`.

### Storefronts

`shops.json` is made from DataSF's [Registered Business Locations](https://data.sf.gov/d/g8m3-pdis) (public domain, PDDL) by `node tools/build-shops.mjs`, which downloads the register itself. Each walk-in business's position, kind of trade and trading name are kept, and the name goes on the sign over its door; a shopfront with no business left to name says what it sells. A business needs only one neighbour where the city's [zoning map](https://data.sf.gov/d/3i4a-hu95) (PDDL) marks a commercial district, and four elsewhere, so that home registrations do not turn houses into shops. The kinds are listed in `public/js/shops.js`.

### Muni, the kerb and speed limits

`node tools/build-grade.mjs` makes `grade.json`: the cut and fill that leaves every street level from kerb to kerb and climbing only along its length, with level junctions, so the blocks of a steep street step like San Francisco's. No street is graded much steeper than 32%. It takes a couple of minutes. Run it again if `streets.json` or the hills in `city.json` change, and restart the shared-city server, which builds the same ground.

`node tools/build-muni.mjs` makes `muni.json` (bus routes and stops) and `curb.json` (parking meters, parklets, speed limits) from DataSF: [routes](https://data.sf.gov/d/9exe-acju), [stops](https://data.sf.gov/d/i28k-bkz6), [meters](https://data.sf.gov/d/8vzz-qzz9), [parklet permits](https://data.sf.gov/d/jczu-j2ku) and [speed limits](https://data.sf.gov/d/3t7b-gebn), all public domain (PDDL). Buses drive their own lines and wait at their stops; rail lines appear on stop flags but have no trains. Meters are thinned to suit the half-size city. Streets with no posted limit are 25 mph. Traffic keeps to the limit, and a patrol car that sees you 20 mph over it gives chase.

## License

The code is released under the [MIT License](LICENSE). The map data comes from other sources and keeps its own terms; the MIT license does not cover it.

| File in `public/data/` | Source | License |
|---|---|---|
| `muni.json`, `curb.json` | City and County of San Francisco, via DataSF | Public domain (PDDL) |
| `streets.json` | City and County of San Francisco, via DataSF | Public domain (PDDL) |
| `buildings.json` | DataSF Building Footprints | Public domain (PDDL) |
| `shops.json` | DataSF Registered Business Locations | Public domain (PDDL) |
| `buildings-osm.json` | © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), via Overture Maps | [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/) |

If you redistribute `buildings-osm.json`, or a database adapted from it, keep the OpenStreetMap credit and follow the ODbL.

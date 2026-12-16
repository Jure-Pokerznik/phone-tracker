# Simpa phone price tracker

Scrapes prepaid phones from hrvatskitelekom.hr once a day, keeps price history per phone,
records changes (new / removed / returned / price up / price down) and shows it all in a dashboard.

## Setup
    npm install            # needs Node 22.13 or newer (uses the built-in SQLite)
    npx playwright install chromium
    npm test                 # parsing, exclusion and database checks

## First run (do this headed, to check the page behaves)
    npm run scrape:headed    # watch it close popups and click "load more"; saves debug files in data/debug/
    npm run scrape:dry       # headless, prints what it found, writes nothing
    npm run scrape           # real run, writes data/tracker.db

## Dashboard
    npm run dashboard        # http://127.0.0.1:8080   (HOST=0.0.0.0 PORT=8080 to open it to your network)
    npm run demo             # preview with fake data, separate DB

## Daily run (cron, 07:00)
    0 7 * * * cd /path/to/tmobile-tracker && /usr/bin/node scraper.js >> data/scraper.log 2>&1

## Config (config.json)
- `exclude.names`: exact names to skip (case/space-insensitive)
- `exclude.keywords`: substring, or `re:` regex, matched against the name (watches, tablets, ...)
- `loadMoreSelector`: set a CSS selector if the "load more" button isn't auto-detected
- Excluded phones are never stored. Remove a name from the list and it will show up as "new".

## Safety behaviour
- Scrape fails (0 phones, page changed): run is marked `error`, debug screenshot + HTML saved, DB untouched.
- Far fewer phones than usual: run is marked `partial` and nothing is marked "removed".
- Dashboard shows a banner when the last run wasn't OK.

## Telegram later
`changes.notified` is already there: send every row with `notified = 0` after a run, then set it to 1.

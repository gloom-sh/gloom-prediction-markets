# Prediction Markets for Gloom

Event markets from Polymarket, Kalshi, Gemini, Limitless, Crypto.com, Polymarket US, and Pascal in one table: price, spread, 24h volume, liquidity, and close date, filtered by venue and category. Open a market for its order book, recent trades, outcome breakdown, price history, and resolution rules.

## Install

Requires Gloom 0.15.0 or newer. Gloom restores this plugin once for existing installations when it moves out of the core app: saved panes keep working because the pane and template ids are unchanged, a previously disabled plugin stays disabled, and a deliberate removal is respected.

```sh
gloomberb install gloom-sh/gloom-prediction-markets
```

Open `PM` in the command bar, or `PM <query>` to land on a search. `PM polymarket:fed` scopes the search to one venue.

## Usage

Categories are the pane's tabs: `h`/`l` or the left and right arrows move between them, and with Shift they step through the venues. The query bar above the table holds the search (`/`), the venue filter (All venues is Polymarket and Kalshi; the other venues are picked one at a time), and the view: top, ending soon, new, or watchlist (`1` to `4`). `w` stars the selected market for the watchlist; the up and down arrows move between the search field and the table. Open a market for its detail: its figures across the top, then overview (outcomes, price history and its range, description), order book, trades, and rules, which `h`/`l` switch between. Polymarket books and trades update live over its websocket while a market is open; Kalshi is polled. `o` opens the market on its venue, `r` refreshes.

`gloomberb predictions [venue] [category] [tab] [search...]` launches the app straight into the pane, for example `gloomberb predictions polymarket world ending iran`. `gloomberb fn prediction-markets` returns the same model headlessly. Its rows are dated by when the venue last refreshed their prices, where it says so (Polymarket); a market Polymarket has not refreshed in a day is left out, and `--stale` lists it with `not refreshed since <date>` as its status.

The headless Top report compares 24h volume within each unit and interleaves those lists. It does not rank dollars against contract counts. Search fills in reported metrics for a bounded set of hits; an unknown metric stays blank. Group deadlines remain the earliest deadline among the listed targets, even when the venue still reports the row as open.

The plugin also registers a `prediction-markets.series` chart-series capability, so a market's price history can be plotted in the chart composer next to anything else Gloom charts.

## Data

Polymarket's public Gamma, CLOB, and data APIs, Kalshi's public trade API, and the public market endpoints of Gemini, Limitless, Crypto.com, Polymarket US, and Pascal. Unofficial and unauthenticated; if a venue changes its shape the pane breaks until this plugin is updated, which is one reason it is a plugin rather than part of the core app. Nothing goes through Gloom Cloud. Responses are cached in plugin persistence so the pane has something to show before the first fetch.

## Development

```sh
bun install
# Link a Gloom checkout, as the plugin installer does:
ln -s /path/to/gloomberb node_modules/gloomberb
ln -s /path/to/gloomberb/node_modules/react node_modules/react
bun run typecheck
bun test
```

`gloomberb` and `react` are peer dependencies, never real ones. Gloom symlinks its own copies into every plugin directory on install and on load, so there is exactly one instance of each in the process. CI links the host the same way.

## License

MIT

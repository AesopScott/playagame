# PlayAGame.ai

Game Night is the homepage for Lost the Plot, Admit It, Not My President, and Game of Gnomes. The three party games run in phone-only rooms. The first player becomes game master, plays alongside everyone else, and can pass control to another player. Game of Gnomes is a solo browser game and uses its existing browser save key.

## Build and verify

1. Run `npm ci`.
2. Run `npm test` and `npm run build`.
3. Start `npx wrangler pages dev -c wrangler.jsonc -c wrangler.rooms.jsonc --port 8788`.
4. Run `npm run smoke -- http://localhost:8788` in another terminal.

`site/` contains Game Night and the phone app. The original root HTML, JavaScript, and CSS files supply Game of Gnomes. The build writes both to `dist/` and redirects the original Game of Gnomes page URLs.

## Release and rollback

GitHub Actions deploys the room Worker, then publishes the Pages build and tests the production domain. The Pages project is `playagame-ai`. It uses an internal binding to the `playagame-rooms` Worker, which stores one room per Durable Object. Rooms expire six hours after creation. The release uses the existing GitHub Cloudflare credentials.

`VERSION` is the product version served at `/version.json`. The smoke test checks that version, game pages, and a full room round for each multiplayer game on the production domain.

To roll back the site, select the prior successful production deployment in Cloudflare Pages. That restores the earlier Game of Gnomes homepage independently of the room Worker.

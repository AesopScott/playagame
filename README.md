# PlayAGame.ai

Game Night is the homepage for Lost the Plot, Admit It, Not My President, I’d Buy That!, and Game of Gnomes. Players join the four party games on their phones. The first player becomes game master, plays alongside everyone else, and can pass control to another player. Game of Gnomes is a solo browser game and uses its existing browser save key.

The game master can choose Remote when creating a party room or switch modes in the lobby or during play. Remote puts each story and read-aloud response on every player’s screen. The round leader still controls when to move on.

In any multiplayer room, the game master can choose **Watch on TV**, then **Open TV view** or **Share TV link**. Open that link on a TV browser or cast the TV view from another device. The display follows the room in either play mode. It shows stories, public responses, and results while leaving private choices and game controls on players’ phones.

In Lost the Plot, the room plays one fixed storyline over one regular round per starting player. Each storyline has 12 chapters. Smaller rooms play the first and last chapters and a selection of chapters in between. Each player gets a different secret objective and replaces three marked words in a prepared response. Each replacement can be a suggested word or a write-in word or short phrase that fits the sentence. The first submission starts a shared 45-second Undo countdown. Players can undo and edit again until the countdown ends or everyone submits. An optional waiting tune plays on the submitted screen. The reader rotates through the players in join order and reads the anonymous responses aloud. Each funniest vote earns the author a point, and each correct author guess earns the voter a point. A detective sting plays when the funniest response is revealed. The results show the response you voted for, your author guess, and who wrote it. The funniest response earns its author one bonus point per write-in. The next chapter opens when everyone taps Ready. The highest score after the last chapter wins, with a separate sudden-death prompt for a tie.

In Admit It, each player takes one turn as reader, in join order. The reader opens the clues one at a time. Everyone names a player for each of three questions, then predicts the culprit. Picking a player tied for the most votes on a question earns one point, and predicting the culprit earns three more. The room advances together through each clue’s results, the culprit reveal, and the next case. After the last case, everyone taps Master Detective to see the winner, final scores, and who received the most accusations across the game. A draw settles ties for the round culprit and the highest final score. Everyone tied for most accused is shown in the final standings.

In Not My President, each player leads one crisis in join order. Each player gets four private solutions that nobody else receives that round. They pick one and replace one of its three marked words with a word or short phrase. If two answers match, the second player is asked to try a different replacement. The round leader taps Cabinet Input to open voting for everyone at once. Each vote earns the solution’s author one point. After the last round, everyone taps Hail to the Chief to reveal the winner and play the music. A draw settles a tie for first place.

The finale uses the U.S. Army Ceremonial Band’s recording of “Hail to the Chief,” with the opening ruffles and flourishes trimmed. [U.S. Army Band Ceremonial Music Guide](https://usarmyband.com/ceremonial-music-guide)

In I’d Buy That!, everyone pitches the same absurd product with their own set of audience, campaign, and slogan options. Each step has a write-in choice. In person, players rotate through the hotseat in join order and read every complete pitch aloud before opening voting. Remote play goes straight to the ballot once everyone submits. Everyone pitches and can vote for someone else’s pitch. Each vote received and each write-in used earns one point. Everyone taps to advance, and the highest total wins after the last product. A draw settles a tie for first place.

Each browser keeps a local session. Opening a game reserves a link such as `playagame.ai/123⟧ and displays a QR code. Reloading preserves the reservation. A pending number is held for 15 minutes and can be renewed while the game page is open. Starting a multiplayer room holds its number until the room expires. The directory assigns codes from `100⟧ to `999⟧ and only recycles released or expired codes. A Game of Gnomes invite opens the solo game on the recipient’s device.

## Build and verify

1. Run `npm ci`.
2. Run `npm test` and `npm run build`.
3. Start `npx wrangler pages dev -c wrangler.jsonc -c wrangler.rooms.jsonc --port 8788`.
4. Run `npm run smoke -- http://localhost:8788` in another terminal.

`site/` contains Game Night and the phone app. The original root HTML, JavaScript, and CSS files supply Game of Gnomes. The build writes both to `dist/` and redirects the original Game of Gnomes page URLs.

## Release and rollback

GitHub Actions deploys the room Worker, then publishes the Pages build and tests the production domain. The Pages project is `playagame-ai`. It uses an internal binding to the `playagame-rooms` Worker, which stores one room per Durable Object. Rooms expire six hours after creation. The release uses the existing GitHub Cloudflare credentials.

`VERSION` is the product version served at `/version.json`. The smoke test checks that version, game pages, and a full room round for each multiplayer game on the production domain.

An open game checks for a newer site version while it polls its room. Players can reload from the update notice and resume the same room. Submit any draft first to save it on the server.

To roll back the site, select the prior successful production deployment in Cloudflare Pages. That restores the earlier Game of Gnomes homepage independently of the room Worker.

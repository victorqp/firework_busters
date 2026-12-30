# Putting the game online for free

Cloudflare builds the game from your GitHub repository and hosts it. Every push to `main`
updates it. You need no server, and nothing has to run on your own computer.

## 1. Make an account

1. Sign up at <https://dash.cloudflare.com/sign-up> with an e-mail address and password.
2. Confirm the e-mail Cloudflare sends you.
3. When asked for a plan, choose **Free**. When asked to add a website or domain, skip it.

## 2. Pick your free address

1. In the dashboard, open **Workers & Pages**.
2. Next to **Your subdomain**, select **Change** and choose a name, for example `yourname`.

Your game will be at `https://firework-busters.yourname.workers.dev`. Everybody can see this
name, so do not use your e-mail address.

## 3. Connect the repository

1. In **Workers & Pages**, select **Create application**, then **GitHub**.
2. Sign in to GitHub and allow access to this one repository.
3. Select the repository and check these settings:

   | Setting | Value |
   |---|---|
   | Project or Worker name | `firework-busters`, the same as `name` in `wrangler.jsonc` |
   | Build command | `npm run build` |
   | Deploy command | `npx wrangler deploy` |

4. Select **Save and Deploy** and wait a few minutes.

If the names differ, the build fails. Change `name` in `wrangler.jsonc` if you want another one.

## 4. Check it

Open the address on two devices and choose **Play** on both. You should end up in the
same room.

Every push is tested first, including every map. That takes a few minutes. When something is wrong the
build stops and the version that is online stays there; the build log says what to fix.

## What is free

At the time of writing the free plan includes unlimited page and map downloads, 100,000 requests
and 13,000 GB-seconds of game rooms per day, and 3,000 build minutes per month. With ten messages
per second per player, that is about 55 hours of play per day, added up over all players. Beyond
it the game stops until 00:00 UTC; on the free plan nothing is charged. See the current
[limits](https://developers.cloudflare.com/durable-objects/platform/pricing/).

## Without GitHub

You can also send the game straight from your computer.

1. Do steps 1 and 2 above.
2. In the dashboard, open your profile, then **API Tokens** and **Create Token**. Use the template
   **Edit Cloudflare Workers**, choose your account and, under zones, all zones. Copy the token.
3. Put it in `.env`, which is never committed. This does not show what you paste:

   ```sh
   read -rsp 'Token: ' T; echo "CLOUDFLARE_API_TOKEN=$T" >> .env; unset T
   ```

4. Run `npm run deploy`. The address is on one of the last lines.

On a computer with a browser, `npx wrangler login` does the same as steps 2 and 3. If you connect the
repository later, use the same Worker name and the game keeps its address and leaderboard.

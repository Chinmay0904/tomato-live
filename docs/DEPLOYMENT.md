# Deploy Tomato Live on Render

1. Publish this repository publicly on GitHub, including the root `render.yaml` and `Dockerfile`.
2. Sign in to the [Render dashboard](https://dashboard.render.com/) and choose **New → Blueprint**. Connect GitHub, select your repository and choose its `main` branch.
3. Give the Blueprint a name. Use the root `render.yaml` and confirm the preview lists one **Free** Docker web service. Enter the assessment's mock signing key when prompted for `PAYMENT_WEBHOOK_SECRET`. Set the same value in your local ignored `.env`. Click **Deploy Blueprint**. Render generates a separate private JWT signing key.
4. After deployment, open the service URL followed by `/health` and `/docs`. Wait for a healthy worker. In your project terminal run the following commands with your actual service URL.

```powershell
npm run verify -- https://YOUR-SERVICE.onrender.com
# Optional real offer-expiry test, approximately 31 seconds
$env:BASE_URL = "https://YOUR-SERVICE.onrender.com"
npm run timeout
Remove-Item Env:BASE_URL
```

5. Open a private browser window and check the dashboard, `/health` and `/docs` without any saved login. Run the verification command again after your final deployment. Submit the public repository URL and the service root URL. Include the Swagger URL if the form allows it.

## Updating a deployed service

Push to the GitHub branch connected to Render. A local commit alone will not deploy. Under the service's **Settings → Build & Deploy → Auto-Deploy**, use **On Commit** to release each push, or **After CI Checks Pass** to wait for GitHub Actions. Confirm the deployed commit and service health before sharing the link. See [Render's deployment guide](https://render.com/docs/deploys).

**Free hosting limits.** [Render Free](https://render.com/docs/free) sleeps after 15 minutes of inactivity. Startup can take about a minute and the SQLite file is lost on sleep, restart or redeploy. Open `/health` before a scheduled evaluation and start with new actors. For tests that span restarts or require immediate unattended availability, use a persistent, always-running host. [Blueprint documentation](https://render.com/docs/infrastructure-as-code).

## Docker and environment settings

Use a single persistent Node or Docker service. Build with `npm ci --omit=dev` and start with `npm start`, or run `docker compose up --build` after setting a random JWT secret in `.env`. Generate one with `node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"`.

| Variable | Evaluation setting |
| --- | --- |
| `NODE_ENV` | `production` |
| `HOST`, `PORT` | `0.0.0.0` and the host's assigned port |
| `JWT_SECRET` | Private random value, at least 32 bytes |
| `ENABLE_EVAL_ENDPOINT` | `true` |
| `PAYMENT_WEBHOOK_SECRET` | Mock signing value specified in the assessment brief |
| `DB_PATH` | `data/live.sqlite` on persistent local disk. Mount `/app/data` for Docker |
| `ENABLE_DEMO`, `ENABLE_RATE_LIMITING` | `true` |

Expose HTTPS, disable proxy buffering for SSE and use `/health` for readiness. Keep the worker running continuously. The evaluation actor hook and publicly specified mock payment secret are intended only for isolated test data. Disable evaluation and demo endpoints and rotate the webhook secret before handling any real data.

# Deploy EduBridge on Render

Connect the GitHub repository to Render and create a Blueprint from `render.yaml`. The Blueprint configures a Node web service, a health check at `/api/health`, and a generated session secret. Review the plan and any costs in the Render dashboard before applying it.

For a manual Web Service, select Node, use `npm install --omit=dev` as the build command and `node server.js` as the start command. Set `NODE_VERSION` to `22.14.0` and configure a strong random `SESSION_SECRET` in the dashboard. Render supplies `PORT` automatically.

## Storage

The free plan uses an ephemeral filesystem. SQLite changes can disappear on restart or redeploy. For durable SQLite storage, use a paid instance with a persistent disk mounted at `/opt/render/project/src/data` (the default data directory). Keep a single instance for this SQLite deployment. Back up the database regularly.

## Verify

After deployment, open the HTTPS URL displayed by Render and visit `/api/health`. Test login, learning paths and the dashboard. Add the actual live URL to the GitHub repository's About website field and README. The localhost URL only works on the computer running the app.

Render references

- https://render.com/docs/deploy-node-express-app
- https://render.com/docs/node-version
- https://render.com/docs/disks

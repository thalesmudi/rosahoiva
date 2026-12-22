# RosaHoiva backend deployment

## First administrator provisioning

The initial administrator username is `admin`. The `provision:admin` command reads a temporary 4–8 digit PIN from `ROSAHOIVA_INITIAL_ADMIN_PIN`. It refuses to modify the database when any administrator exists or when the reserved username is already taken. The created administrator must change this PIN before any application API or socket access.

Production procedure in SiteGround's Node.js project root:

1. Deploy the application and install its dependencies.
2. Set the required production environment variables and deploy the database migration with `npm run prisma:migrate:deploy --workspace=backend` (from the repository root). From the `backend` directory, use `npm run prisma:migrate:deploy`.
3. Configure `ROSAHOIVA_INITIAL_ADMIN_PIN` in SiteGround with the temporary PIN you intend to use.
4. Run `npm run provision:admin --workspace=backend` once. The equivalent command from the `backend` directory is `npm run provision:admin`.
5. Remove `ROSAHOIVA_INITIAL_ADMIN_PIN` from the SiteGround environment and restart/redeploy the application so the setting is no longer present.
6. Sign in using username `admin` and the temporary PIN.
7. Immediately choose a new PIN on the mandatory PIN-change screen.

The provisioning command does not print the PIN. Do not put the temporary value in command-line arguments, deployment logs, or source control. The existing `seed` and test-user seed commands are not used for production administrator provisioning.

# Discord test environment

## Deploy from testing to development

**Build The Earth Testing** is the dedicated bot for `#main-testing` and `#staff-testing` in BTE Development Hub. Run this from a clean checkout of the reviewed commit on the Docker host. Use PowerShell 7, Docker Compose, and an authenticated Infisical CLI. Set `TEST_DISCORD_APPLICATION_ID` and the test secrets in the dedicated Infisical project described below.

```powershell
pwsh -File scripts/deploy-testing.ps1 -Repository BuildTheEarth/main-bot -InfisicalProjectId '<test project ID>'
```

For the owner's fork, use `-Repository Jasupa/main-bte-bot`. For the dedicated project using its Development environment, add `-InfisicalEnvironment dev`. The deploying account needs permission to push to that repository's `testing` and `development` branches. The command can create those branches on first use.

The command pushes the selected commit to `testing`, builds its image, runs the existing config checks and starts the test bot using Infisical. It advances `development` to the same commit only after the bot registers its commands and reports ready in Discord. Both branch updates are fast-forward only. Production still follows the separate release process from `main`.

Members with **Testing Reviewer**, **Bot Developers** or **Administrators** access can use both Dev Hub test channels while the operator keeps the host running. The test database uses a persistent volume and can be reset or restored by the operator following the procedure below.

## Local Suggestion Panel test with your own bot

The local profile uses [Main Testing](https://discord.com/channels/706317564904472627/1578814768645668984) and [Staff Testing](https://discord.com/channels/706317564904472627/1578814927827763240). Both channels are in the same Discord server. The Main channel shows Main suggestions. The Staff channel can display both sources and run the weekly publication manually.

1. Use a dedicated test application from your own Discord Developer Portal account. Ask a server administrator to install it with the `bot` and `applications.commands` scopes. Grant the bot View Channel, Send Messages, Read Message History, Embed Links, Create Public Threads, Send Messages in Threads, Manage Threads, and Add Reactions in both test channels. Create a **Testing Reviewer** role with no server-wide permissions. In both test channels deny View Channel for `@everyone` and grant the allowed roles View Channel, Send Messages, Read Message History, and Use Application Commands. Server staff can grant Testing Reviewer to members who volunteer to review. The preview checks the configured roles on every interaction. This mode only needs the standard Guilds gateway intent.
2. In your Infisical `test` environment under `/main-bot`, set `TEST_DISCORD_APPLICATION_ID` to your application's ID, `TEST_DISCORD_REVIEWER_ROLE_IDS` to a comma-separated list of allowed roles, and `TEST_DISCORD_TOKEN` to your bot token. Add separate generated passwords as `TEST_DB_PASSWORD` and `TEST_DB_ADMIN_PASSWORD`. The channel IDs are already in the [local profile](../config/_local-suggestion-test.json5). The dedicated Main Bot Test project uses its `dev` environment for this setup, so use `--env=dev` with that project.
3. From the PR preview checkout, run these commands in PowerShell with a working Docker engine and an authenticated Infisical CLI. `docker info` should report the Linux server before you start. Repeat the build and `up` after changing local code.

   ```powershell
   $env:INFISICAL_PROJECT_ID = '<your Infisical project ID>'
   $env:INFISICAL_ENVIRONMENT = 'dev'  # Use 'test' if you created a separate test environment.
   function test_compose {
       $infisicalArgs = @('secrets-manager', 'run', "--projectId=$env:INFISICAL_PROJECT_ID", "--env=$env:INFISICAL_ENVIRONMENT", '--path=/main-bot', '--', 'docker', 'compose', '-f', 'compose.test.yml') + $args
       if ($MyInvocation.ExpectingInput) {
           $input | infisical @infisicalArgs
       } else {
           infisical @infisicalArgs
       }
   }

   docker build -t main-bot:test .
   test_compose up -d --wait
   test_compose logs -f bot
   ```

After `Local suggestion test ready in Main Testing and Staff Testing`, run `/suggest` in each channel. Then run `/suggestion-dashboard` in Main and Staff. In Staff you can also check `publish: True`. To stop the local bot and database while keeping the data, run `test_compose down`.

For a database admin session, run `test_compose exec test-db mariadb --user=root --password` and enter the test admin password from Infisical at the prompt. The database is confined to the Compose project. To test legacy data, follow the import procedure below with a sanitized SQL dump. In PowerShell, replace the `< /secure/sanitized-legacy.sql` redirect and its command with the following equivalent:

```powershell
Get-Content -Raw 'C:\path\to\sanitized-legacy.sql' | test_compose exec -T test-db sh -ec 'MYSQL_PWD="$MARIADB_PASSWORD" exec mariadb --user="$MARIADB_USER" "$MARIADB_DATABASE"'
```

In production the weekly dashboard menus use the existing `suggestions.main` and `suggestions.staff` channels. Set `suggestionDashboard.channels.main` or `.staff` only if a different destination is needed. An explicit `suggestionDashboard.enabled: false` disables the feature. The local profile is selected only when `TEST_DISCORD_APPLICATION_ID` is set.

## Shared Discord test environment on separate servers

The bot runs on one Docker host. Reviewers use their own Discord accounts in the test servers and can ask the host operator to load a clean database or a sanitized legacy snapshot.

## Discord access and configuration

1. Reuse **Main Testing** (`730642056564834346`) and **Staff Testing** (`1459394081041158371`) if the project still controls them. Otherwise create two private servers and update `guilds.main` and `guilds.staff` in the test config. Create separate invites for the reviewers and give their own accounts the Discord Administrator permission on those servers. Assign the corresponding `ADMIN` roles and any feature roles from the test config. For PR #386, assign `SUGGESTION_DASHBOARD` and enable `suggestionDashboard.enabled`. The dashboard uses the test suggestions channels by default.
2. Create a dedicated test Discord application. Enable **Server Members Intent** and **Message Content Intent**. Install it in both test servers with the `bot` and `applications.commands` scopes. On the disposable test servers the bot needs permission to manage channels, roles, messages and threads for moderation and suggestion tests. Keep its highest role above roles that it must manage. Verify both guilds are visible to the bot.
3. Configure the channel and role IDs in [the test config template](../config/_test-config.json5). Create a suggestions and a discussion channel in each guild, and fill in the logging channel IDs. Use the channel types required by the feature under review. Existing role maps for the test guilds are inherited, and the `roles` entries in the test config override them. For new guilds, add role mappings for the features you plan to exercise.

Share invites and role assignments with reviewers through the project's private coordination channel. Test accounts can have a scoped Discord Administrator role without sharing an account password or a bot token.

## Infisical and the Docker host

Use a dedicated Infisical project for testing. Create an environment with slug `test` and folder `/main-bot`. If the plan has reached its environment limit, use `dev` in that dedicated project and set `INFISICAL_ENVIRONMENT=dev` below. Grant the test host identity read access to the folder and store these values there.

| Secret | Value |
| --- | --- |
| `TEST_BOT_CONFIG` | Contents of the filled-in test config template. Use test-only values for any integrations you enable. |
| `TEST_DISCORD_TOKEN` | Token for the dedicated Discord test application. |
| `TEST_DB_PASSWORD` | Generated password for the database account scoped to `main_bot_test`. |
| `TEST_DB_ADMIN_PASSWORD` | Separate generated MariaDB administrator password for the test host operator. |

Install Docker with Compose and the [Infisical CLI](https://infisical.com/docs/cli/reference) on the shared Linux host. Authenticate the CLI with the dedicated identity before running these commands. Keep credentials outside Git and keep the checkout on the test host.

```bash
export INFISICAL_PROJECT_ID='<test project ID>'
export INFISICAL_ENVIRONMENT=test
test_compose() {
    infisical secrets-manager run --projectId="$INFISICAL_PROJECT_ID" --env="$INFISICAL_ENVIRONMENT" --path=/main-bot -- \
        docker compose -f compose.test.yml "$@"
}

docker build -t main-bot:test .
test_compose up -d --wait
test_compose logs -f bot
```

Look for `Connected to database`, `Logged in to Discord`, and `Loaded interaction handlers`. In both test guilds, have a reviewer run `/ping` and test a command that needs the assigned role. The startup check verifies that the token belongs to a bot present in exactly the two configured guilds. The database is on an internal Docker network.

## Admin access and an old database

The host operator manages the test instance and uses `TEST_DB_ADMIN_PASSWORD` for MariaDB administration. Give a reviewer a separate login scoped to `main_bot_test`, or have the operator run resets and restores on request. MariaDB uses the Compose passwords on initial volume creation. When rotating the bot or instance admin password, change the existing MariaDB account as well as its Infisical value.

The host operator opens an admin session with `test_compose exec test-db mariadb --user=root --password`. To give a reviewer an independent account, generate a unique hexadecimal password for them and run the following there. Replace `<reviewer-password>` with the generated value. Repeat this step after recreating the database volume.

```sql
CREATE USER IF NOT EXISTS 'main_bot_reviewer'@'%' IDENTIFIED BY '<reviewer-password>';
ALTER USER 'main_bot_reviewer'@'%' IDENTIFIED BY '<reviewer-password>';
GRANT ALL PRIVILEGES ON `main_bot_test`.* TO 'main_bot_reviewer'@'%';
```

Give the reviewer password privately only to people with an approved reviewer role, or use a separate reviewer-only Infisical folder. Discord roles control the bot and channel access. The host operator also grants and revokes SQL access. If reviewers share a login, rotate its password when someone loses access. The account can create, edit and drop tables in `main_bot_test`. The application and root credentials stay with the operator.

### Reviewer connection strings

The default Compose file keeps MariaDB inside Docker. To allow remote SQL clients on a shared host, the operator runs Compose with the optional loopback override. From the same authenticated shell as above:

```bash
infisical secrets-manager run --projectId="$INFISICAL_PROJECT_ID" --env="$INFISICAL_ENVIRONMENT" --path=/main-bot -- \
    docker compose -f compose.test.yml -f compose.test-review.yml up -d --wait test-db
```

On a host that provides reviewer access, pass `-EnableReviewerDatabaseAccess` on each deploy to keep the loopback binding. The reviewer uses their existing SSH tunnel access to the test host. The port stays bound to the host's loopback interface. Anyone testing directly on the host can use the same local address without the tunnel.

```bash
ssh -N -L 127.0.0.1:13306:127.0.0.1:13306 <ssh-user>@<test-host>
mariadb --host=127.0.0.1 --port=13306 --user=main_bot_reviewer --password main_bot_test
```

For a GUI client, use host `127.0.0.1`, port `13306`, database `main_bot_test`, username `main_bot_reviewer` and the privately shared password. If the client accepts a URL, fill in the password in `mysql://main_bot_reviewer:<url-encoded-reviewer-password>@127.0.0.1:13306/main_bot_test`. Percent-encode reserved characters in the password. If the host uses a different port, set `TEST_DB_REVIEW_PORT` when starting the override and update the right-hand port in the SSH command.

### Legacy database restore

Use a sanitized SQL dump with secrets, personal data and pending effects such as reminders or punishments removed. Keep the legacy schema and representative records. Export the dump without `CREATE DATABASE`, `USE`, or cross-schema statements, and remap Discord IDs where an end-to-end feature needs them. Keep the source dump outside the checkout. The bot applies TypeORM schema synchronization during startup, so load the snapshot before starting the bot.

For a clean import, the following commands delete the **test** Docker volume and all data in it. The import runs with the schema-scoped account.

```bash
test_compose down --volumes
test_compose up -d --wait test-db
test_compose exec -T test-db sh -ec \
    'MYSQL_PWD="$MARIADB_PASSWORD" exec mariadb --user="$MARIADB_USER" "$MARIADB_DATABASE"' \
    < /secure/sanitized-legacy.sql
test_compose run --rm --no-deps bot sh -ec 'node scripts/prepare-test-config.cjs && npm start migrate_suggestion_dashboard'
test_compose up -d bot
test_compose logs -f bot
```

Before and after startup, compare row counts and a few representative records in the tables touched by the PR. For #386, verify the `suggestion_dashboard_posts` table exists and that older suggestions are still browsable. Restore the original snapshot before repeating a schema-change test.

## Deploy a reviewed PR revision

On the shared host, use a throwaway checkout of the reviewed PR revision that includes this test setup. Use a commit-specific image tag and run Compose from the trusted deployment checkout. The PR image receives the test bot token and the schema-scoped database password, so review the exact revision before deployment. Both the base image and the PR image use the same test Discord application and database volume.

```bash
sha=$(git -C /srv/main-bot-pr rev-parse --short=12 HEAD)
export TEST_BOT_IMAGE="main-bot:test-$sha"
docker build -t "$TEST_BOT_IMAGE" /srv/main-bot-pr
test_compose up -d --no-deps bot
test_compose logs -f bot
```

To roll back the image, unset `TEST_BOT_IMAGE` and run `test_compose up -d bot`. Restore the test database snapshot as well if the PR changed its schema or data.

## Review handoff

| Handoff item | Owner and acceptance check |
| --- | --- |
| Shared host | The project names a Docker host and an operator. The operator deploys the reviewed commit, checks the bot is ready, and shares the commit SHA with reviewers. |
| Reviewer access | A Discord administrator gives reviewers access to the test channels. Each reviewer can run the slash commands with their own account. The operator supplies schema-level database access or performs resets and restores on request. |
| Legacy snapshot | A BuildTheEarth database maintainer supplies a sanitized dump through the project's private handoff. The operator records the fixture date and the result of a clean restore and migration. |

Use the [two-channel Suggestion Panel profile](#local-suggestion-panel-test-with-your-own-bot) to verify that Main only displays Main suggestions, Staff can browse both sources, and the weekly publication is available from Staff. A local preview is available while its operator keeps the host and bot running.

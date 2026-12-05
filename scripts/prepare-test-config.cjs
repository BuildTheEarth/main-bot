const fs = require("node:fs/promises")
const path = require("node:path")
const JSON5 = require("json5")

const productionGuilds = ["690908396404080650", "704929831246233681"]

function requireId(value, label) {
    if (typeof value !== "string" || !/^\d{17,20}$/.test(value) || /^0+$/.test(value)) {
        throw new Error(`Set ${label} to a valid Discord ID.`)
    }
    return value
}

async function discordGet(request, token, endpoint) {
    const response = await request(`https://discord.com/api/v10/${endpoint}`, {
        headers: { Authorization: `Bot ${token}` },
        signal: AbortSignal.timeout(10000)
    })
    if (!response.ok)
        throw new Error(
            `Discord rejected the test bot preflight (HTTP ${response.status}).`
        )
    return response.json()
}

async function prepare(configDir, env, request = fetch) {
    const token = env.TEST_DISCORD_TOKEN
    const password = env.TEST_DB_PASSWORD
    if (!token || !password)
        throw new Error("Inject TEST_DISCORD_TOKEN and TEST_DB_PASSWORD.")

    const defaults = JSON5.parse(
        await fs.readFile(path.join(configDir, "_config.json5"), "utf8")
    )
    const database = {
        type: "mariadb",
        host: "test-db",
        name: "main_bot_test",
        user: "main_bot_test",
        pass: password
    }
    if (env.TEST_DISCORD_APPLICATION_ID) {
        const applicationId = requireId(
            env.TEST_DISCORD_APPLICATION_ID,
            "TEST_DISCORD_APPLICATION_ID"
        )
        const profile = JSON5.parse(
            await fs.readFile(
                path.join(configDir, "_local-suggestion-test.json5"),
                "utf8"
            )
        )
        const bot = await discordGet(request, token, "users/@me")
        if (!bot.bot || bot.id !== applicationId) {
            throw new Error(
                "TEST_DISCORD_TOKEN must belong to TEST_DISCORD_APPLICATION_ID."
            )
        }
        await discordGet(request, token, `guilds/${profile.guilds.main}`)
        await fs.writeFile(
            path.join(configDir, "local-test.json5"),
            JSON.stringify({
                ...defaults,
                ...profile,
                token,
                database,
                reactionRoles: {}
            }),
            { mode: 0o600 }
        )
        console.log("Wrote the local suggestion test configuration.")
        return
    }

    let settings
    try {
        settings = JSON5.parse(env.TEST_BOT_CONFIG)
    } catch {
        throw new Error("TEST_BOT_CONFIG must contain a valid JSON5 configuration.")
    }
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
        throw new Error("TEST_BOT_CONFIG must be a JSON5 object.")
    }

    const { roles, ...overrides } = settings
    const main = requireId(overrides.guilds?.main, "guilds.main")
    const staff = requireId(overrides.guilds?.staff, "guilds.staff")
    if (main === staff || [main, staff].some(id => productionGuilds.includes(id))) {
        throw new Error("Configure two distinct Discord test guilds.")
    }

    for (const name of ["main", "staff"]) {
        requireId(overrides.suggestions?.[name], `suggestions.${name}`)
        requireId(
            overrides.suggestions?.discussion?.[name],
            `suggestions.discussion.${name}`
        )
    }
    for (const name of ["modLogs", "snippetLogs", "pointLog"]) {
        requireId(overrides.logging?.[name], `logging.${name}`)
    }

    const guildIds = (await discordGet(request, token, "users/@me/guilds?limit=3")).map(
        guild => guild.id
    )
    if (guildIds.length !== 2 || !guildIds.includes(main) || !guildIds.includes(staff)) {
        throw new Error(
            "The test Discord application must belong only to the two configured guilds."
        )
    }

    for (const [name, id] of Object.entries({ main, staff })) {
        const roleFile = path.join(configDir, "extensions", "roles", `${id}.json5`)
        const checkedInRoles = await fs
            .readFile(roleFile, "utf8")
            .then(JSON5.parse)
            .catch(error => {
                if (error.code === "ENOENT") return {}
                throw error
            })
        const roleMap = { ...checkedInRoles, ...roles?.[name], ANY: id }
        requireId(roleMap.ADMIN, `roles.${name}.ADMIN`)
        for (const [role, roleId] of Object.entries(roleMap)) {
            requireId(roleId, `roles.${name}.${role}`)
            if (role !== "ANY" && roleId === id)
                throw new Error(`Give roles.${name}.${role} a dedicated role.`)
        }
        await fs.writeFile(roleFile, JSON.stringify(roleMap), { mode: 0o600 })
    }

    const config = {
        ...defaults,
        reactionRoles: {},
        ...overrides,
        token,
        jenkinsEnv: false,
        database
    }
    await fs.writeFile(path.join(configDir, "config.json5"), JSON.stringify(config), {
        mode: 0o600
    })
    console.log("Wrote isolated Discord and MariaDB test configuration.")
}

module.exports = prepare

if (require.main === module) {
    prepare(path.resolve(__dirname, "../config"), process.env).catch(error => {
        console.error(`Test configuration failed: ${error.message}`)
        process.exitCode = 1
    })
}

const assert = require("node:assert/strict")
const fs = require("node:fs/promises")
const os = require("node:os")
const path = require("node:path")
const test = require("node:test")
const JSON5 = require("json5")
const prepare = require("../scripts/prepare-test-config.cjs")

const id = "123456789012345678"

async function fixture(t) {
    const configDir = await fs.mkdtemp(path.join(os.tmpdir(), "main-bot-test-config-"))
    t.after(() => fs.rm(configDir, { recursive: true, force: true }))
    const source = path.join(__dirname, "../config")
    await fs.mkdir(path.join(configDir, "extensions"))
    await Promise.all([
        fs.copyFile(
            path.join(source, "_config.json5"),
            path.join(configDir, "_config.json5")
        ),
        fs.copyFile(
            path.join(source, "_test-config.json5"),
            path.join(configDir, "_test-config.json5")
        ),
        fs.cp(
            path.join(source, "extensions", "roles"),
            path.join(configDir, "extensions", "roles"),
            { recursive: true }
        )
    ])
    const config = JSON5.parse(
        await fs.readFile(path.join(configDir, "_test-config.json5"), "utf8")
    )
    config.suggestions = { main: id, staff: id, discussion: { main: id, staff: id } }
    config.logging = { modLogs: id, snippetLogs: id, pointLog: id }
    config.roles = { main: { ADMIN: id }, staff: { ADMIN: id } }
    return { config, configDir }
}

function env(config) {
    return {
        TEST_BOT_CONFIG: JSON.stringify(config),
        TEST_DISCORD_TOKEN: "test-token",
        TEST_DB_PASSWORD: "test-password"
    }
}

function discord(guilds) {
    return async () => ({ ok: true, json: async () => guilds.map(id => ({ id })) })
}

test("writes a config for the private database and preserves checked-in test roles", async t => {
    const { config, configDir } = await fixture(t)
    config.database = { host: "production", name: "main_bot" }
    await prepare(configDir, env(config), discord(Object.values(config.guilds)))
    const written = JSON.parse(
        await fs.readFile(path.join(configDir, "config.json5"), "utf8")
    )
    assert.equal(written.token, "test-token")
    assert.equal(written.database.host, "test-db")
    assert.equal(written.database.name, "main_bot_test")
    const roles = JSON.parse(
        await fs.readFile(
            path.join(configDir, "extensions", "roles", `${config.guilds.main}.json5`),
            "utf8"
        )
    )
    assert.equal(roles.ADMIN, id)
    assert.equal(roles.ANY, config.guilds.main)
    assert.ok(roles.MODERATOR)
})

test("rejects production guilds and tokens belonging to other guilds before writing config", async t => {
    const { config, configDir } = await fixture(t)
    const production = "690908396404080650"
    await assert.rejects(
        prepare(
            configDir,
            env({ ...config, guilds: { ...config.guilds, main: production } })
        ),
        /distinct Discord test guilds/
    )
    const guildsWithProduction = [...Object.values(config.guilds), production]
    await assert.rejects(
        prepare(configDir, env(config), discord(guildsWithProduction)),
        /only to the two configured guilds/
    )
    await assert.rejects(fs.access(path.join(configDir, "config.json5")), {
        code: "ENOENT"
    })
})

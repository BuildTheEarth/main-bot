import { Events, MessageFlags, PermissionFlagsBits, TextChannel } from "discord.js"
import type BotClient from "../struct/BotClient.js"
import commandToSlash from "./commandUtils.util.js"

export default async function startLocalSuggestionTest(client: BotClient): Promise<void> {
    client.localSuggestionTest = true
    await client.config.load("local-test.json5")
    const { guilds, suggestions } = client.config
    const reviewerRoleIds = (process.env.TEST_DISCORD_REVIEWER_ROLE_IDS ?? "")
        .split(",")
        .map(id => id.trim())
    if (reviewerRoleIds.some(id => !/^\d{17,20}$/.test(id) || id === guilds.main))
        throw new Error(
            "Set TEST_DISCORD_REVIEWER_ROLE_IDS to explicit reviewer role IDs."
        )
    const everyone = [guilds.main]
    client.roles = { ANY: everyone, SUGGESTION_DASHBOARD: everyone }

    const [suggest, dashboard, interactions] = await Promise.all([
        import("../commands/suggest.command.js"),
        import("../commands/suggestion-dashboard.command.js"),
        import("../events/interactionCreate.event.js")
    ])
    const commands = [suggest.default, dashboard.default]
    for (const command of commands) client.customCommands.set(command.name, command)
    const commandDefinitions = commands.flatMap(command =>
        commandToSlash(command).map(builder =>
            builder.setDefaultPermission(true).toJSON()
        )
    )
    const testChannels = [suggestions.main, suggestions.staff]

    client.once(Events.ClientReady, async ready => {
        if (ready.user.id !== process.env.TEST_DISCORD_APPLICATION_ID) {
            throw new Error(
                "The local test app does not match TEST_DISCORD_APPLICATION_ID."
            )
        }
        const guild = await ready.guilds.fetch(guilds.main)
        const roles = await guild.roles.fetch()
        if (reviewerRoleIds.some(id => !roles.has(id)))
            throw new Error(
                "A configured reviewer role does not exist in the test server."
            )
        const bot = await guild.members.fetchMe()
        for (const id of testChannels) {
            const channel = await guild.channels.fetch(id)
            if (!(channel instanceof TextChannel) || channel.guildId !== guild.id) {
                throw new Error(
                    `Local test channel ${id} must be a text channel in the configured server.`
                )
            }
            if (
                !channel
                    .permissionsFor(bot)
                    ?.has([
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.SendMessages,
                        PermissionFlagsBits.ReadMessageHistory,
                        PermissionFlagsBits.EmbedLinks,
                        PermissionFlagsBits.CreatePublicThreads,
                        PermissionFlagsBits.SendMessagesInThreads,
                        PermissionFlagsBits.ManageThreads,
                        PermissionFlagsBits.AddReactions
                    ])
            ) {
                throw new Error(
                    `Grant the local test bot the required permissions in channel ${id}.`
                )
            }
        }

        await client.initDatabase()
        await client.modals.load()
        for (const command of commandDefinitions) await guild.commands.create(command)
        client.on(Events.InteractionCreate, async interaction => {
            if (interaction.user.bot || !interaction.isRepliable()) return
            if (
                interaction.guildId !== guild.id ||
                !testChannels.includes(interaction.channelId ?? "")
            )
                return
            if (!interaction.inCachedGuild()) return
            const memberRoles = interaction.member.roles.cache
            if (!reviewerRoleIds.some(id => memberRoles.has(id))) {
                await interaction.reply({
                    content: "You need an approved reviewer role to use this preview.",
                    flags: MessageFlags.Ephemeral
                })
                return
            }
            await interactions.default.call(client, interaction)
        })
        client.logger.info(
            "Local suggestion test ready in Main Testing and Staff Testing."
        )
    })
    await client.login()
}

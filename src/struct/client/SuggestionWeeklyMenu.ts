import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    PermissionFlagsBits,
    TextChannel
} from "discord.js"
import { hexToNum } from "@buildtheearth/bot-utils"
import { Cron } from "croner"
import BotClient from "../BotClient.js"
import SuggestionDashboardPost from "../../entities/SuggestionDashboardPost.entity.js"
import {
    createSuggestionQuery,
    discordDateRange,
    getWeeklyPeriod,
    SUGGESTION_DASHBOARD_PREFIX
} from "../../util/suggestionDashboard.util.js"

export default class SuggestionWeeklyMenu {
    private job?: Cron
    private publishing = false

    constructor(private client: BotClient) {}

    schedule(): void {
        this.job?.stop()
        const publish = () =>
            this.publish().catch(error => {
                this.client.logger.error(
                    `Suggestion dashboard weekly post: ${String(error)}`
                )
            })
        this.job = new Cron("0 9 * * 1", { timezone: "UTC" }, publish)
        void publish()
    }

    private async getPublicationChannel(source: "main" | "staff"): Promise<TextChannel> {
        const channelId = this.client.config.suggestions[source]
        if (!channelId || this.client.config.suggestionDashboard?.enabled === false)
            throw new Error("The suggestion dashboard is not configured.")
        const channel = await this.client.channels.fetch(channelId)
        if (
            !(channel instanceof TextChannel) ||
            channel.guild.id !== this.client.config.guilds[source]
        )
            throw new Error(
                `Configure a text channel in the ${source} guild for suggestions.${source}.`
            )
        const user = this.client.user
        if (!user) throw new Error("The bot is not ready.")
        const permissions = channel.permissionsFor(user)
        if (
            !permissions?.has([
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
                PermissionFlagsBits.EmbedLinks,
                PermissionFlagsBits.ReadMessageHistory
            ])
        )
            throw new Error(
                "Dashboard channel requires View Channel, Send Messages, Embed Links and Read Message History."
            )

        return channel
    }

    private async findExistingPublication(
        channel: TextChannel,
        key: string,
        marker: string
    ) {
        const stored = await SuggestionDashboardPost.findOne({ key })
        if (stored) {
            try {
                return await channel.messages.fetch(stored.messageId)
            } catch (error) {
                if ((error as { code?: number }).code !== 10008) throw error
            }
        }
        const recent = await channel.messages.fetch({ limit: 100 })
        const recovered = recent.find(
            message =>
                message.author.id === this.client.user?.id &&
                message.embeds.some(embed => embed.footer?.text === marker)
        )
        if (recovered)
            await SuggestionDashboardPost.getRepository().save({
                key,
                messageId: recovered.id
            })
        return recovered
    }

    async publish(): Promise<string | null> {
        if (this.publishing) return null
        this.publishing = true
        try {
            const now = new Date()
            let period = getWeeklyPeriod(now)
            const scheduled = new Date(period.monday)
            scheduled.setUTCHours(9)
            if (now < scheduled) {
                now.setUTCDate(now.getUTCDate() - 7)
                period = getWeeklyPeriod(now)
            }
            const urls: string[] = []
            for (const source of ["main", "staff"] as const) {
                try {
                    urls.push(await this.publishToChannel(source, period))
                } catch (error) {
                    this.client.logger.error(
                        `Suggestion dashboard ${source} weekly post: ${String(error)}`
                    )
                }
            }
            if (!urls.length) throw new Error("Could not publish either weekly overview.")
            return urls.join("\n")
        } finally {
            this.publishing = false
        }
    }

    private async publishToChannel(
        source: "main" | "staff",
        period: ReturnType<typeof getWeeklyPeriod>
    ): Promise<string> {
        const channel = await this.getPublicationChannel(source)
        const key = `${channel.id}:${period.monday}`
        const marker = `suggestion-dashboard:${key}`
        const existing = await this.findExistingPublication(channel, key, marker)
        if (existing) return existing.url
        const filters = {
            query: "",
            status: "all",
            source: source === "staff" ? ("all" as const) : ("main" as const),
            from: period.from,
            to: period.to
        }
        const total = await createSuggestionQuery(filters).getCount()
        const range = discordDateRange(period)
        const description =
            "Open the weekly overview or search all suggestions. Your menu and search results are only visible to you."
        const embed = new EmbedBuilder()
            .setColor(hexToNum(this.client.config.colors.info))
            .setTitle("Suggestions · weekly overview")
            .setDescription(
                `**${total} new suggestions** from ${
                    source === "staff" ? "Main and Staff" : "Main"
                }\n${range}\n\n${description}`
            )
            .setFooter({ text: marker })
        const payload = {
            embeds: [embed],
            allowedMentions: { parse: [] as [] },
            components: [
                new ActionRowBuilder<ButtonBuilder>().addComponents(
                    new ButtonBuilder()
                        .setCustomId(
                            `${SUGGESTION_DASHBOARD_PREFIX}week:${period.from}:${period.to}`
                        )
                        .setLabel("Browse previous week")
                        .setStyle(ButtonStyle.Primary),
                    new ButtonBuilder()
                        .setCustomId(`${SUGGESTION_DASHBOARD_PREFIX}open`)
                        .setLabel("All suggestions / search")
                        .setStyle(ButtonStyle.Secondary)
                )
            ]
        }
        const message = await channel.send(payload)
        await SuggestionDashboardPost.getRepository().save({
            key,
            messageId: message.id
        })
        return message.url
    }
}

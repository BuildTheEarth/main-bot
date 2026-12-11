import {
    GuildMember,
    ChatInputCommandInteraction,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    Interaction,
    ButtonInteraction,
    StringSelectMenuInteraction,
    ModalSubmitInteraction,
    MessageFlags,
    ModalBuilder,
    StringSelectMenuBuilder,
    TextInputBuilder,
    TextInputStyle,
    escapeMarkdown
} from "discord.js"
import { formatTimestamp, hexToNum, noop, truncateString } from "@buildtheearth/bot-utils"
import { discordEpoch } from "../../util/discordEpoch.js"
import { randomUUID } from "crypto"
import type BotClient from "../BotClient.js"
import BotGuildMember from "../discord/BotGuildMember.js"
import SuggestionWeeklyMenu from "./SuggestionWeeklyMenu.js"
import {
    DASHBOARD_STATUSES,
    createSuggestionQuery,
    getWeeklyPeriod,
    SUGGESTION_DASHBOARD_PREFIX,
    DashboardFilters,
    validateFilters,
    discordDateRange
} from "../../util/suggestionDashboard.util.js"

interface Session extends DashboardFilters {
    guildId: string
    canViewStaff: boolean
    owner: string
    page: number
    expires: number
    period: string
    busy: boolean
}

const PAGE_SIZE = 5
const SESSION_TTL = 30 * 60 * 1000
const periods: Record<string, string> = {
    "all": "All dates",
    "week": "Previous calendar week",
    "7": "Last 7 days",
    "30": "Last 30 days",
    "90": "Last 90 days",
    "custom": "Custom date range"
}
function escapeSuggestionText(text: string, length: number): string {
    return truncateString(escapeMarkdown(text).replace(/@/g, "@\u200b"), length)
}

function selectRow(
    id: string,
    action: string,
    placeholder: string,
    options: Record<string, string>,
    selected: string
) {
    return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId(`${SUGGESTION_DASHBOARD_PREFIX}${id}:${action}`)
            .setPlaceholder(placeholder)
            .addOptions(
                Object.entries(options).map(([value, label]) => ({
                    label,
                    value,
                    default: value === selected
                }))
            )
    )
}

function button(
    id: string,
    action: string,
    label: string,
    disabled = false,
    style = ButtonStyle.Secondary
) {
    return new ButtonBuilder()
        .setCustomId(`${SUGGESTION_DASHBOARD_PREFIX}${id}:${action}`)
        .setLabel(label)
        .setStyle(style)
        .setDisabled(disabled)
}

function inputRow(
    name: string,
    label: string,
    value: string,
    placeholder: string,
    length = 10
) {
    return new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
            .setCustomId(name)
            .setLabel(label)
            .setStyle(TextInputStyle.Short)
            .setRequired(false)
            .setMaxLength(length)
            .setPlaceholder(placeholder)
            .setValue(value)
    )
}

export default class SuggestionDashboard {
    private sessions = new Map<string, Session>()
    private weeklyMenu: SuggestionWeeklyMenu

    constructor(private client: BotClient) {
        this.weeklyMenu = new SuggestionWeeklyMenu(client)
    }

    scheduleWeeklyPublishing(): void {
        if (!this.getConfigurationError()) this.weeklyMenu.schedule()
    }

    private canViewStaffSuggestions(interaction: Interaction): boolean {
        return (
            interaction.guildId === this.client.config.guilds.staff &&
            !!interaction.member
        )
    }

    private async canUseDashboard(
        interaction: Interaction,
        publish = false
    ): Promise<boolean> {
        if (!interaction.member || !interaction.guildId) return false
        if (publish && !this.canViewStaffSuggestions(interaction)) return false
        if (
            interaction.guildId !== this.client.config.guilds.main &&
            interaction.guildId !== this.client.config.guilds.staff
        )
            return false
        const member =
            interaction.member instanceof GuildMember
                ? interaction.member
                : await (
                      await this.client.guilds.fetch(interaction.guildId)
                  ).members.fetch(interaction.user.id)
        return BotGuildMember.hasRole(
            member,
            this.client.roles.SUGGESTION_DASHBOARD,
            this.client
        )
    }

    private getConfigurationError(): string | null {
        if (
            this.client.config.suggestionDashboard?.enabled === false ||
            !this.client.config.suggestions?.main ||
            !this.client.config.suggestions?.staff
        )
            return "The suggestion dashboard is not configured yet. Ask an Admin to set it up."
        return null
    }

    async openDashboard(
        interaction: ChatInputCommandInteraction,
        publish = false
    ): Promise<void> {
        const error = this.getConfigurationError()
        if (error || !(await this.canUseDashboard(interaction, publish))) {
            await interaction.reply({
                content:
                    error ||
                    "The Main dashboard requires Builder+. Everyone in the Staff server can browse Main and Staff suggestions and publish weekly menus.",
                flags: MessageFlags.Ephemeral
            })
            return
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral })
        try {
            if (publish) {
                const messageUrl = await this.weeklyMenu.publish()
                await interaction.editReply({
                    content: messageUrl
                        ? `The weekly menu is ready: ${messageUrl}`
                        : "The weekly update is already being processed. Please try again shortly."
                })
            } else {
                const [id, session] = this.createSession(
                    interaction.user.id,
                    interaction.guildId || "",
                    this.canViewStaffSuggestions(interaction)
                )
                await interaction.editReply(await this.renderSession(id, session))
            }
        } catch (error) {
            this.client.logger.error(`Suggestion dashboard: ${String(error)}`)
            await interaction.editReply({
                content:
                    "The dashboard could not be loaded. Ask an Admin to check the database and bot channel permissions.",
                embeds: [],
                components: []
            })
        }
    }

    private createSession(
        owner: string,
        guildId: string,
        canViewStaff: boolean
    ): [string, Session] {
        this.removeExpiredSessions()
        const oldest = this.sessions.keys().next().value
        if (this.sessions.size >= 1000 && oldest) this.sessions.delete(oldest)
        const id = randomUUID().slice(0, 12)
        const session: Session = {
            guildId,
            canViewStaff,
            owner,
            page: 0,
            expires: Date.now() + SESSION_TTL,
            period: "all",
            query: "",
            status: "all",
            source: canViewStaff ? "all" : "main",
            from: "",
            to: "",
            busy: false
        }
        this.sessions.set(id, session)
        return [id, session]
    }

    private removeExpiredSessions(): void {
        for (const [id, session] of this.sessions) {
            if (session.expires < Date.now()) this.sessions.delete(id)
        }
    }

    private setDatePeriod(session: Session, period: string): void {
        const now = new Date()
        session.period = period
        session.from = ""
        session.to = ""
        if (period === "week") {
            const { from, to } = getWeeklyPeriod(now)
            session.from = from
            session.to = to
        }
        if (["7", "30", "90"].includes(period)) {
            session.to = discordEpoch(now).slice(0, 10)
            now.setUTCDate(now.getUTCDate() - (Number(period) - 1))
            session.from = discordEpoch(now).slice(0, 10)
        }
        session.page = 0
    }

    private async renderSession(id: string, session: Session) {
        const query = createSuggestionQuery({
            ...session,
            source: session.canViewStaff ? session.source : "main"
        })
        const total = await query.getCount()
        const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
        session.page = Math.max(0, Math.min(pages - 1, session.page))
        const rows = await query
            .skip(session.page * PAGE_SIZE)
            .take(PAGE_SIZE)
            .getMany()
        const range = discordDateRange(session)
        const search = session.query
            ? `Search: **${escapeSuggestionText(session.query, 200)}**`
            : "Newest suggestions first."
        const page = `Page ${session.page + 1}/${pages}`
        const footer = `${page} · Only visible to you · Session expires after 30 minutes of inactivity`
        const heading = `**${total} suggestions** · ${DASHBOARD_STATUSES[session.status]}`
        const embed = new EmbedBuilder()
            .setColor(hexToNum(this.client.config.colors.info))
            .setTitle(
                session.canViewStaff
                    ? "Suggestion dashboard · Main & Staff"
                    : "Suggestion dashboard · Main"
            )
            .setDescription([heading, range, search].join("\n"))
            .setFooter({ text: footer })
        for (const suggestion of rows) {
            const number = await suggestion.getIdentifier()
            const source = suggestion.staff ? "Staff" : "Main"
            const status =
                DASHBOARD_STATUSES[suggestion.status || "open"] || suggestion.status
            const title = escapeSuggestionText(suggestion.title, 190)
            const body = escapeSuggestionText(suggestion.body, 350) || "No description."
            const date = formatTimestamp(suggestion.createdAt)
            const link = `[Open in Discord](${suggestion.getURL(this.client)})`
            embed.addFields({
                name: truncateString(`${source} #${number} · ${title}`, 256),
                value: `${body}\n**${status}** · ${date} · ${link}`
            })
        }
        if (!rows.length)
            embed.addFields({
                name: "No suggestions found",
                value: "Adjust your filters or select Reset. Deleted suggestions are not shown."
            })
        return {
            content: "",
            embeds: [embed],
            components: [
                selectRow(id, "status", "Status", DASHBOARD_STATUSES, session.status),
                selectRow(id, "period", "Date", periods, session.period),
                selectRow(
                    id,
                    "source",
                    "Server",
                    session.canViewStaff
                        ? { all: "Main + Staff", main: "Main only", staff: "Staff only" }
                        : { main: "Main only" },
                    session.source
                ),
                new ActionRowBuilder<ButtonBuilder>().addComponents(
                    button(id, "previous", "← Previous", session.page === 0),
                    button(id, "next", "Next →", session.page >= pages - 1),
                    button(id, "search", "Search / dates", false, ButtonStyle.Primary),
                    button(id, "reset", "Reset"),
                    button(id, "refresh", "Refresh")
                )
            ],
            allowedMentions: { parse: [] as [] }
        }
    }

    private buildSearchModal(id: string, session: Session) {
        return new ModalBuilder()
            .setCustomId(`${SUGGESTION_DASHBOARD_PREFIX}${id}:filters`)
            .setTitle("Search and filter suggestions")
            .addComponents(
                inputRow(
                    "query",
                    "Search title and description",
                    session.query,
                    "Search text",
                    200
                ),
                inputRow("from", "From (inclusive)", session.from, "YYYY-MM-DD"),
                inputRow("to", "To (inclusive)", session.to, "YYYY-MM-DD")
            )
    }

    async handleInteraction(interaction: Interaction): Promise<void> {
        if (
            !(
                interaction.isButton() ||
                interaction.isStringSelectMenu() ||
                interaction.isModalSubmit()
            ) ||
            !interaction.customId.startsWith(SUGGESTION_DASHBOARD_PREFIX)
        )
            return
        try {
            const error = this.getConfigurationError()
            if (error || !(await this.canUseDashboard(interaction))) {
                await interaction.reply({
                    content: error || "You do not have access to this dashboard.",
                    flags: MessageFlags.Ephemeral
                })
                return
            }
            this.removeExpiredSessions()
            const [id, action, end] = interaction.customId
                .slice(SUGGESTION_DASHBOARD_PREFIX.length)
                .split(":")
            if (interaction.isButton() && (id === "open" || id === "week")) {
                await interaction.deferReply({ flags: MessageFlags.Ephemeral })
                const [key, session] = this.createSession(
                    interaction.user.id,
                    interaction.guildId || "",
                    this.canViewStaffSuggestions(interaction)
                )
                if (id === "week") {
                    session.from = action
                    session.to = end
                    session.period = "custom"
                    validateFilters(session)
                }
                await interaction.editReply(await this.renderSession(key, session))
                return
            }
            const session = this.sessions.get(id)
            if (
                !session ||
                session.owner !== interaction.user.id ||
                session.guildId !== interaction.guildId
            ) {
                await interaction.reply({
                    content:
                        "This menu has expired, the bot has restarted, or the menu belongs to someone else. Open a new menu from the weekly post or /suggestion-dashboard.",
                    flags: MessageFlags.Ephemeral
                })
                return
            }
            if (session.busy) {
                await interaction.reply({
                    content:
                        "Your previous selection is still being processed. Please try again shortly.",
                    flags: MessageFlags.Ephemeral
                })
                return
            }
            session.canViewStaff = this.canViewStaffSuggestions(interaction)
            if (!session.canViewStaff) session.source = "main"
            session.expires = Date.now() + SESSION_TTL
            if (
                (interaction.isButton() && action === "search") ||
                (interaction.isStringSelectMenu() &&
                    action === "period" &&
                    interaction.values[0] === "custom")
            ) {
                await interaction.showModal(this.buildSearchModal(id, session))
                return
            }
            await this.updateSession(interaction, id, action, session)
        } catch (error) {
            this.client.logger.error(`Suggestion dashboard interaction: ${String(error)}`)
            const content =
                "Could not load suggestions. Try again or open /suggestion-dashboard."
            if (interaction.deferred || interaction.replied)
                await interaction
                    .followUp({ content, flags: MessageFlags.Ephemeral })
                    .catch(noop)
            else
                await interaction
                    .reply({ content, flags: MessageFlags.Ephemeral })
                    .catch(noop)
        }
    }

    private async updateSession(
        interaction:
            | ButtonInteraction
            | StringSelectMenuInteraction
            | ModalSubmitInteraction,
        id: string,
        action: string,
        session: Session
    ): Promise<void> {
        session.busy = true
        try {
            const next = { ...session }
            if (interaction.isModalSubmit()) {
                if (!(await this.readSearchForm(interaction, action, next, session)))
                    return
            } else {
                await interaction.deferUpdate()
                this.applySessionAction(interaction, action, next)
            }
            await interaction.editReply(await this.renderSession(id, next))
            Object.assign(session, next)
        } finally {
            session.busy = false
        }
    }

    private async readSearchForm(
        interaction: ModalSubmitInteraction,
        action: string,
        next: Session,
        current: Session
    ): Promise<boolean> {
        try {
            if (action !== "filters") throw new Error("Invalid form.")
            next.query = interaction.fields.getTextInputValue("query").trim()
            next.from = interaction.fields.getTextInputValue("from").trim()
            next.to = interaction.fields.getTextInputValue("to").trim()
            next.period = next.from || next.to ? "custom" : "all"
            next.page = 0
            validateFilters(next)
            if (
                next.from === current.from &&
                next.to === current.to &&
                current.period !== "custom"
            )
                this.setDatePeriod(next, current.period)
        } catch (error) {
            await interaction.reply({
                content: (error as Error).message,
                flags: MessageFlags.Ephemeral
            })
            return false
        }
        if (interaction.isFromMessage()) await interaction.deferUpdate()
        else await interaction.deferReply({ flags: MessageFlags.Ephemeral })
        return true
    }

    private applySessionAction(
        interaction: ButtonInteraction | StringSelectMenuInteraction,
        action: string,
        next: Session
    ): void {
        if (interaction.isStringSelectMenu()) {
            this.applyFilterSelection(action, interaction.values[0], next)
            return
        }
        switch (action) {
            case "previous":
                next.page--
                break
            case "next":
                next.page++
                break
            case "reset":
                next.query = ""
                next.status = "all"
                next.source = next.canViewStaff ? "all" : "main"
                this.setDatePeriod(next, "all")
                break
            case "refresh":
                break
            default:
                throw new Error("Invalid action.")
        }
    }

    private applyFilterSelection(action: string, value: string, next: Session): void {
        switch (action) {
            case "status":
                next.status = value
                break
            case "source":
                if (!next.canViewStaff && value !== "main")
                    throw new Error("Staff suggestions are restricted.")
                next.source = value as Session["source"]
                break
            case "period":
                if (!Object.hasOwn(periods, value) || value === "custom")
                    throw new Error("Invalid period.")
                this.setDatePeriod(next, value)
                break
            default:
                throw new Error("Invalid filter.")
        }
        validateFilters(next)
        next.page = 0
    }
}

import {
    GuildMember,
    Interaction,
    ButtonInteraction,
    StringSelectMenuInteraction,
    ModalSubmitInteraction,
    MessageFlags
} from "discord.js"
import { noop } from "@buildtheearth/bot-utils"
import { discordEpoch } from "../../util/discordEpoch.js"
import { randomUUID } from "crypto"
import type BotClient from "../BotClient.js"
import BotGuildMember from "../discord/BotGuildMember.js"
import Suggestion, { SuggestionFilters } from "../../entities/Suggestion.entity.js"
import { getPreviousWeek } from "../../util/suggestionDates.util.js"
import type CommandMessage from "../CommandMessage.js"
import {
    buildSuggestionDashboard,
    buildSuggestionSearchModal,
    DATE_PERIODS,
    STATUS_LABELS
} from "../../menus/suggestionDashboard.menu.js"

interface Session extends SuggestionFilters {
    guildId: string
    canViewStaff: boolean
    owner: string
    page: number
    expires: number
    period: string
    busy: boolean
}

export default class SuggestionDashboard {
    static readonly INTERACTION_PREFIX = "sugd:"
    private static readonly SESSION_TTL = 30 * 60 * 1000

    // Filters and page state belong to the current session. Reopen the command after a restart.
    private sessions = new Map<string, Session>()
    constructor(private client: BotClient) {}

    private canViewStaffSuggestions(interaction: Interaction): boolean {
        return (
            interaction.guildId === this.client.config.guilds.staff &&
            !!interaction.member
        )
    }

    private async canUseDashboard(interaction: Interaction): Promise<boolean> {
        if (!interaction.member || !interaction.guildId) return false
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

    async openDashboard(message: CommandMessage): Promise<void> {
        const interaction = message.message
        const guildId = interaction.guildId
        if (!guildId || !(await this.canUseDashboard(interaction))) {
            await message.sendErrorMessage("noPerms")
            return
        }

        await message.continue(true)
        try {
            const [id, session] = this.createSession(
                interaction.user.id,
                guildId,
                this.canViewStaffSuggestions(interaction)
            )
            await message.edit(await this.renderSession(id, session))
        } catch (error) {
            this.client.logger.error(`Suggestion dashboard: ${String(error)}`)
            await message.edit({
                content: "The dashboard could not be loaded. Please try again later.",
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
            expires: Date.now() + SuggestionDashboard.SESSION_TTL,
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
            const { from, to } = getPreviousWeek(now)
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

    private validateFilters(filters: SuggestionFilters): void {
        if (
            filters.query.length > 200 ||
            !Object.hasOwn(STATUS_LABELS, filters.status) ||
            !["all", "main", "staff"].includes(filters.source)
        )
            throw new Error("Invalid search filter.")
        for (const date of [filters.from, filters.to]) {
            if (!date) continue
            const parsed = new Date(date)
            if (
                !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
                date < "2000-01-01" ||
                date > "2100-12-31" ||
                Number.isNaN(parsed.getTime()) ||
                discordEpoch(parsed).slice(0, 10) !== date
            )
                throw new Error("Enter a valid date as YYYY-MM-DD (2000–2100).")
        }
        if (filters.from && filters.to && filters.from > filters.to)
            throw new Error("The start date must be on or before the end date.")
    }

    private async renderSession(id: string, session: Session) {
        const pageSize = 5
        const filters: SuggestionFilters = {
            ...session,
            source: session.canViewStaff ? session.source : "main"
        }
        this.validateFilters(filters)
        const query = Suggestion.createFilteredQuery(filters)
        const total = await query.getCount()
        const pages = Math.max(1, Math.ceil(total / pageSize))
        session.page = Math.max(0, Math.min(pages - 1, session.page))
        const rows = await query
            .skip(session.page * pageSize)
            .take(pageSize)
            .getMany()
        return buildSuggestionDashboard(
            this.client,
            `${SuggestionDashboard.INTERACTION_PREFIX}${id}`,
            session,
            rows,
            total,
            pages
        )
    }

    async handleInteraction(interaction: Interaction): Promise<void> {
        if (
            !(
                interaction.isButton() ||
                interaction.isStringSelectMenu() ||
                interaction.isModalSubmit()
            ) ||
            !interaction.customId.startsWith(SuggestionDashboard.INTERACTION_PREFIX)
        )
            return
        try {
            if (!(await this.canUseDashboard(interaction))) {
                await interaction.reply({
                    content: this.client.messages.getMessage(
                        "noPerms",
                        interaction.locale
                    ),
                    flags: MessageFlags.Ephemeral
                })
                return
            }
            this.removeExpiredSessions()
            const [id, action] = interaction.customId
                .slice(SuggestionDashboard.INTERACTION_PREFIX.length)
                .split(":")
            const session = this.sessions.get(id)
            if (
                !session ||
                session.owner !== interaction.user.id ||
                session.guildId !== interaction.guildId
            ) {
                await interaction.reply({
                    content:
                        "This dashboard session is no longer available to you. Open a new one with /suggestion-dashboard.",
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
            session.expires = Date.now() + SuggestionDashboard.SESSION_TTL
            if (
                (interaction.isButton() && action === "search") ||
                (interaction.isStringSelectMenu() &&
                    action === "period" &&
                    interaction.values[0] === "custom")
            ) {
                await interaction.showModal(
                    buildSuggestionSearchModal(
                        `${SuggestionDashboard.INTERACTION_PREFIX}${id}`,
                        session
                    )
                )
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
            this.validateFilters(next)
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
                if (!Object.hasOwn(DATE_PERIODS, value) || value === "custom")
                    throw new Error("Invalid period.")
                this.setDatePeriod(next, value)
                break
            default:
                throw new Error("Invalid filter.")
        }
        this.validateFilters(next)
        next.page = 0
    }
}

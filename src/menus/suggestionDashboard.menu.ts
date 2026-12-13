import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    InteractionEditReplyOptions,
    ModalBuilder,
    StringSelectMenuBuilder,
    TextInputBuilder,
    TextInputStyle,
    escapeMarkdown
} from "discord.js"
import { formatTimestamp, hexToNum, truncateString } from "@buildtheearth/bot-utils"
import type Suggestion from "../entities/Suggestion.entity.js"
import type { SuggestionFilters } from "../entities/Suggestion.entity.js"
import type BotClient from "../struct/BotClient.js"
import { formatSuggestionDateRange } from "../util/suggestionDates.util.js"

interface DashboardPage extends SuggestionFilters {
    canViewStaff: boolean
    page: number
    period: string
}

export const STATUS_LABELS: Record<string, string> = {
    "all": "All statuses",
    "open": "Unanswered",
    "in-progress": "In Progress",
    "approved": "Approved",
    "denied": "Rejected",
    "information": "More information needed",
    "forwarded": "Forwarded",
    "duplicate": "Duplicate",
    "invalid": "Invalid"
}

export const DATE_PERIODS: Record<string, string> = {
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
    customId: string,
    action: string,
    placeholder: string,
    options: Record<string, string>,
    selected: string
) {
    return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId(`${customId}:${action}`)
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
    customId: string,
    action: string,
    label: string,
    disabled = false,
    style = ButtonStyle.Secondary
) {
    return new ButtonBuilder()
        .setCustomId(`${customId}:${action}`)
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

export async function buildSuggestionDashboard(
    client: BotClient,
    customId: string,
    session: DashboardPage,
    rows: Suggestion[],
    total: number,
    pages: number
): Promise<InteractionEditReplyOptions> {
    const range = formatSuggestionDateRange(session.from, session.to)
    const search = session.query
        ? `Search: **${escapeSuggestionText(session.query, 200)}**`
        : "Newest suggestions first."
    const page = `Page ${session.page + 1}/${pages}`
    const footer = `${page} · Only visible to you · Session expires after 30 minutes of inactivity`
    const heading = `**${total} suggestions** · ${STATUS_LABELS[session.status]}`
    const embed = new EmbedBuilder()
        .setColor(hexToNum(client.config.colors.info))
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
        const status = STATUS_LABELS[suggestion.status || "open"] || suggestion.status
        const title = escapeSuggestionText(suggestion.title, 190)
        const body = escapeSuggestionText(suggestion.body, 350) || "No description."
        const date = formatTimestamp(suggestion.createdAt)
        const link = `[Open in Discord](${suggestion.getURL(client)})`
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
            selectRow(customId, "status", "Status", STATUS_LABELS, session.status),
            selectRow(customId, "period", "Date", DATE_PERIODS, session.period),
            selectRow(
                customId,
                "source",
                "Server",
                session.canViewStaff
                    ? { all: "Main + Staff", main: "Main only", staff: "Staff only" }
                    : { main: "Main only" },
                session.source
            ),
            new ActionRowBuilder<ButtonBuilder>().addComponents(
                button(customId, "previous", "← Previous", session.page === 0),
                button(customId, "next", "Next →", session.page >= pages - 1),
                button(customId, "search", "Search / dates", false, ButtonStyle.Primary),
                button(customId, "reset", "Reset"),
                button(customId, "refresh", "Refresh")
            )
        ],
        allowedMentions: { parse: [] as [] }
    }
}

export function buildSuggestionSearchModal(
    customId: string,
    filters: SuggestionFilters
): ModalBuilder {
    return new ModalBuilder()
        .setCustomId(`${customId}:filters`)
        .setTitle("Search and filter suggestions")
        .addComponents(
            inputRow(
                "query",
                "Search title and description",
                filters.query,
                "Search text",
                200
            ),
            inputRow("from", "From (inclusive)", filters.from, "YYYY-MM-DD"),
            inputRow("to", "To (inclusive)", filters.to, "YYYY-MM-DD")
        )
}

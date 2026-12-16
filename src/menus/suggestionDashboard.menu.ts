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

export async function buildSuggestionDashboard(
    client: BotClient,
    customId: string,
    session: DashboardPage,
    rows: Suggestion[],
    total: number,
    pages: number
): Promise<InteractionEditReplyOptions> {
    const start = session.from ? formatTimestamp(new Date(session.from)) : "the beginning"
    const end = session.to
        ? formatTimestamp(new Date(`${session.to}T23:59:59Z`))
        : "no end date"
    const range = session.from || session.to ? `${start} — ${end}` : "All dates"
    const search = session.query
        ? `Search: **${truncateString(
              escapeMarkdown(session.query).replace(/@/g, "@\u200b"),
              200
          )}**`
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
        const title = truncateString(
            escapeMarkdown(suggestion.title).replace(/@/g, "@\u200b"),
            190
        )
        const body =
            truncateString(
                escapeMarkdown(suggestion.body).replace(/@/g, "@\u200b"),
                350
            ) || "No description."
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
    const sourceLabels: Record<string, string> = session.canViewStaff
        ? { all: "Main + Staff", main: "Main only", staff: "Staff only" }
        : { main: "Main only" }
    const selectRows = [
        {
            action: "status",
            label: "Status",
            options: STATUS_LABELS,
            selected: session.status
        },
        {
            action: "period",
            label: "Date",
            options: DATE_PERIODS,
            selected: session.period
        },
        {
            action: "source",
            label: "Server",
            options: sourceLabels,
            selected: session.source
        }
    ].map(({ action, label, options, selected }) =>
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
            new StringSelectMenuBuilder()
                .setCustomId(`${customId}.${action}`)
                .setPlaceholder(label)
                .addOptions(
                    Object.entries(options).map(([value, name]) => ({
                        label: name,
                        value,
                        default: value === selected
                    }))
                )
        )
    )
    const buttons = [
        { action: "previous", label: "← Previous", disabled: session.page === 0 },
        { action: "next", label: "Next →", disabled: session.page >= pages - 1 },
        { action: "search", label: "Search / dates", style: ButtonStyle.Primary },
        { action: "reset", label: "Reset" },
        { action: "refresh", label: "Refresh" }
    ].map(({ action, label, disabled = false, style = ButtonStyle.Secondary }) =>
        new ButtonBuilder()
            .setCustomId(`${customId}.${action}`)
            .setLabel(label)
            .setStyle(style)
            .setDisabled(disabled)
    )

    return {
        content: "",
        embeds: [embed],
        components: [
            ...selectRows,
            new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)
        ],
        allowedMentions: { parse: [] }
    }
}

export function buildSuggestionSearchModal(
    customId: string,
    filters: SuggestionFilters
): ModalBuilder {
    const fields = [
        {
            name: "query",
            label: "Search title and description",
            value: filters.query,
            placeholder: "Search text",
            length: 200
        },
        {
            name: "from",
            label: "From (inclusive)",
            value: filters.from,
            placeholder: "YYYY-MM-DD",
            length: 10
        },
        {
            name: "to",
            label: "To (inclusive)",
            value: filters.to,
            placeholder: "YYYY-MM-DD",
            length: 10
        }
    ].map(({ name, label, value, placeholder, length }) =>
        new ActionRowBuilder<TextInputBuilder>().addComponents(
            new TextInputBuilder()
                .setCustomId(name)
                .setLabel(label)
                .setStyle(TextInputStyle.Short)
                .setRequired(false)
                .setMaxLength(length)
                .setPlaceholder(placeholder)
                .setValue(value)
        )
    )
    return new ModalBuilder()
        .setCustomId(`${customId}.filters`)
        .setTitle("Search and filter suggestions")
        .addComponents(fields)
}

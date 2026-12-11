import { formatTimestamp } from "@buildtheearth/bot-utils"
import { discordEpoch } from "./discordEpoch.js"

export function formatSuggestionDateRange(from: string, to: string): string {
    if (!from && !to) return "All dates"
    const start = from ? formatTimestamp(new Date(from)) : "the beginning"
    const end = to ? new Date(to) : null
    end?.setUTCHours(23, 59, 59, 0)
    return start + " — " + (end ? formatTimestamp(end) : "no end date")
}

export function getPreviousWeek(now: Date): { from: string; to: string } {
    const monday = new Date(now)
    monday.setUTCHours(0, 0, 0, 0)
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7))
    const from = new Date(monday)
    from.setUTCDate(from.getUTCDate() - 7)
    const to = new Date(monday)
    to.setUTCDate(to.getUTCDate() - 1)
    return {
        from: discordEpoch(from).slice(0, 10),
        to: discordEpoch(to).slice(0, 10)
    }
}

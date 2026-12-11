import type { SelectQueryBuilder } from "typeorm"
import Suggestion from "../entities/Suggestion.entity.js"
import { formatTimestamp } from "@buildtheearth/bot-utils"
import { discordEpoch } from "./discordEpoch.js"

export const SUGGESTION_DASHBOARD_PREFIX = "sugd:"

export const DASHBOARD_STATUSES: Record<string, string> = {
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

export interface DashboardFilters {
    query: string
    status: string
    source: "all" | "main" | "staff"
    from: string
    to: string
}

export function discordDateRange({
    from,
    to
}: Pick<DashboardFilters, "from" | "to">): string {
    if (!from && !to) return "All dates"
    const start = from ? formatTimestamp(new Date(from)) : "the beginning"
    const end = to ? new Date(to) : null
    end?.setUTCHours(23, 59, 59, 0)
    return start + " — " + (end ? formatTimestamp(end) : "no end date")
}

export function validateFilters(filters: DashboardFilters): void {
    if (
        filters.query.length > 200 ||
        !Object.hasOwn(DASHBOARD_STATUSES, filters.status) ||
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

export function getWeeklyPeriod(now: Date): { from: string; to: string; monday: string } {
    const monday = new Date(now)
    monday.setUTCHours(0, 0, 0, 0)
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7))
    const from = new Date(monday)
    from.setUTCDate(from.getUTCDate() - 7)
    const to = new Date(monday)
    to.setUTCDate(to.getUTCDate() - 1)
    return {
        from: discordEpoch(from).slice(0, 10),
        to: discordEpoch(to).slice(0, 10),
        monday: discordEpoch(monday).slice(0, 10)
    }
}

export function createSuggestionQuery(
    filters: DashboardFilters
): SelectQueryBuilder<Suggestion> {
    validateFilters(filters)
    const query = Suggestion.getRepository().createQueryBuilder("s")
    if (filters.query) {
        const search = filters.query.toLowerCase().replace(/[!%_]/g, char => `!${char}`)
        query.andWhere(
            "(LOWER(s.title) LIKE :query ESCAPE '!' OR LOWER(s.body) LIKE :query ESCAPE '!')",
            { query: `%${search}%` }
        )
    }
    if (filters.status === "open") {
        query.andWhere("(s.status IS NULL OR s.status = '' OR s.status = 'open')")
    } else if (filters.status !== "all") {
        query.andWhere("s.status = :status", { status: filters.status })
    }
    if (filters.source !== "all")
        query.andWhere("s.staff = :staff", { staff: filters.source === "staff" })
    if (filters.from)
        query.andWhere("s.created_at >= :from", {
            from: new Date(filters.from)
        })
    if (filters.to) {
        const until = new Date(filters.to)
        until.setUTCDate(until.getUTCDate() + 1)
        query.andWhere("s.created_at < :until", { until })
    }
    return query.orderBy("s.created_at", "DESC").addOrderBy("s.id", "DESC")
}

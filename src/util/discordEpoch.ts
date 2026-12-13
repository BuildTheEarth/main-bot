/***
 * Only accepts ms for number
 */
export function discordEpoch(num: Date | number): string {
    const newNum = new Date(num)

    return newNum.toISOString()
}

export function getPreviousUtcWeek(now: Date): { from: string; to: string } {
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

import Command from "../struct/Command.js"

export default new Command({
    name: "suggestion-dashboard",
    aliases: [],
    description: "Browse and search Main and Staff suggestions privately.",

    permission: globalThis.client.roles.SUGGESTION_DASHBOARD,
    args: [],
    async run(client, message) {
        await client.suggestionDashboard.openDashboard(message.message)
    }
})

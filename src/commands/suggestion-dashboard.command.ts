import Command from "../struct/Command.js"
import type BotClient from "../struct/BotClient.js"
import type CommandMessage from "../struct/CommandMessage.js"

export default new Command({
    name: "suggestion-dashboard",
    aliases: [],
    description: "Browse and search Main and Staff suggestions privately.",
    permission: globalThis.client.roles.SUGGESTION_DASHBOARD,
    args: [],
    async run(this: Command, client: BotClient, message: CommandMessage) {
        await client.suggestionDashboard.openDashboard(message.message)
    }
})

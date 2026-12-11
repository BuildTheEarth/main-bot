import { InteractionType } from "discord.js"
import { ComponentHandler } from "../struct/client/ComponentHandlersList.js"
import { SUGGESTION_DASHBOARD_PREFIX } from "../util/suggestionDashboard.util.js"

export default new ComponentHandler({
    name: "SuggestionDashboard",
    prefix: SUGGESTION_DASHBOARD_PREFIX,
    passTypes: [InteractionType.MessageComponent, InteractionType.ModalSubmit],
    async run(client, interaction) {
        await client.suggestionDashboard.handleInteraction(interaction)
    }
})

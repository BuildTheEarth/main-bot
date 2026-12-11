import { InteractionType } from "discord.js"
import { ComponentHandler } from "../struct/client/ComponentHandlersList.js"
import SuggestionDashboard from "../struct/client/SuggestionDashboard.js"

export default new ComponentHandler({
    name: "SuggestionDashboard",
    prefix: SuggestionDashboard.INTERACTION_PREFIX,
    passTypes: [InteractionType.MessageComponent, InteractionType.ModalSubmit],
    async run(client, interaction) {
        await client.suggestionDashboard.handleInteraction(interaction)
    }
})

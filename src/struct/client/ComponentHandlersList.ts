import BotClient from "../BotClient.js"
import pathModule from "path"
import url from "url"
import loadDir from "../../util/loadDir.util.js"
import { InteractionType, Interaction, Collection } from "discord.js"

export interface ComponentHandlerProperties {
    name: string
    prefix: string
    passTypes: InteractionType[]
    run: (client: BotClient, interaction: Interaction) => Promise<unknown>
}

export class ComponentHandler implements ComponentHandlerProperties {
    name: string
    prefix: string
    passTypes: InteractionType[]
    run: (client: BotClient, interaction: Interaction) => Promise<unknown>

    constructor(props: ComponentHandlerProperties) {
        this.name = props.name
        this.prefix = props.prefix
        this.passTypes = props.passTypes
        this.run = props.run.bind(this)
    }
}

export default class ComponentHandlersList {
    client: BotClient
    collection: Collection<string, ComponentHandler> = new Collection()
    constructor(client: BotClient) {
        this.client = client
    }

    async load(): Promise<void> {
        this.collection = await loadDir<ComponentHandler>(
            pathModule.dirname(url.fileURLToPath(import.meta.url)) +
                "/../../componenthandlers/",
            this.client
        )
    }

    findFromIdAndInteractionType(
        id: string,
        interactionType: InteractionType
    ): ComponentHandler | undefined {
        return this.collection.find(
            handler =>
                id.startsWith(handler.prefix) &&
                handler.passTypes.includes(interactionType)
        )
    }
}

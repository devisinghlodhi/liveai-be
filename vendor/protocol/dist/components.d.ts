import { z } from 'zod';
/** Hard limits. The backend truncates to these (and logs) instead of rejecting. */
export declare const LIMITS: {
    readonly outlineMin: 3;
    readonly outlineMax: 7;
    readonly scenesMax: 8;
    readonly bulletsMax: 6;
    readonly diagramNodesMax: 10;
    readonly diagramEdgesMax: 16;
    readonly sequenceActorsMax: 6;
    readonly sequenceMessagesMax: 12;
    readonly codeLinesMax: 40;
    readonly mathStepsMax: 8;
    readonly compareColumnsMin: 2;
    readonly compareColumnsMax: 3;
    readonly comparePointsMax: 6;
    readonly timelineEventsMax: 10;
    readonly chartLabelsMax: 12;
    readonly chartSeriesMax: 3;
    readonly htmlMaxBytes: number;
    readonly textMax: 400;
    readonly narrationWordsSplit: 60;
};
export declare const SLOTS: readonly ["main", "left", "right", "top", "bottom", "aside"];
export declare const slotSchema: z.ZodEnum<{
    main: "main";
    left: "left";
    right: "right";
    top: "top";
    bottom: "bottom";
    aside: "aside";
}>;
export type Slot = z.infer<typeof slotSchema>;
/** An id that cues can target: short, no spaces, no cue syntax characters. */
export declare const idSchema: z.ZodString;
export declare const titleProps: z.ZodObject<{
    text: z.ZodString;
    subtitle: z.ZodOptional<z.ZodString>;
    slot: z.ZodOptional<z.ZodEnum<{
        main: "main";
        left: "left";
        right: "right";
        top: "top";
        bottom: "bottom";
        aside: "aside";
    }>>;
}, z.core.$strip>;
export declare const bulletsProps: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        text: z.ZodString;
    }, z.core.$strip>>;
    slot: z.ZodOptional<z.ZodEnum<{
        main: "main";
        left: "left";
        right: "right";
        top: "top";
        bottom: "bottom";
        aside: "aside";
    }>>;
}, z.core.$strip>;
export declare const diagramProps: z.ZodObject<{
    nodes: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        label: z.ZodString;
        icon: z.ZodOptional<z.ZodString>;
        group: z.ZodOptional<z.ZodString>;
    }, z.core.$strip>>;
    edges: z.ZodDefault<z.ZodArray<z.ZodObject<{
        from: z.ZodString;
        to: z.ZodString;
        label: z.ZodOptional<z.ZodString>;
    }, z.core.$strip>>>;
    direction: z.ZodDefault<z.ZodEnum<{
        LR: "LR";
        TB: "TB";
    }>>;
    slot: z.ZodOptional<z.ZodEnum<{
        main: "main";
        left: "left";
        right: "right";
        top: "top";
        bottom: "bottom";
        aside: "aside";
    }>>;
}, z.core.$strip>;
export declare const sequenceProps: z.ZodObject<{
    actors: z.ZodArray<z.ZodString>;
    messages: z.ZodArray<z.ZodObject<{
        id: z.ZodOptional<z.ZodString>;
        from: z.ZodString;
        to: z.ZodString;
        text: z.ZodString;
    }, z.core.$strip>>;
    actorLabels: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
    slot: z.ZodOptional<z.ZodEnum<{
        main: "main";
        left: "left";
        right: "right";
        top: "top";
        bottom: "bottom";
        aside: "aside";
    }>>;
}, z.core.$strip>;
export declare const codeProps: z.ZodObject<{
    lang: z.ZodString;
    code: z.ZodString;
    title: z.ZodOptional<z.ZodString>;
    slot: z.ZodOptional<z.ZodEnum<{
        main: "main";
        left: "left";
        right: "right";
        top: "top";
        bottom: "bottom";
        aside: "aside";
    }>>;
}, z.core.$strip>;
export declare const mathProps: z.ZodObject<{
    steps: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        tex: z.ZodString;
    }, z.core.$strip>>;
    slot: z.ZodOptional<z.ZodEnum<{
        main: "main";
        left: "left";
        right: "right";
        top: "top";
        bottom: "bottom";
        aside: "aside";
    }>>;
}, z.core.$strip>;
export declare const compareProps: z.ZodObject<{
    columns: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        title: z.ZodString;
        points: z.ZodArray<z.ZodString>;
    }, z.core.$strip>>;
    slot: z.ZodOptional<z.ZodEnum<{
        main: "main";
        left: "left";
        right: "right";
        top: "top";
        bottom: "bottom";
        aside: "aside";
    }>>;
}, z.core.$strip>;
export declare const timelineProps: z.ZodObject<{
    events: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        label: z.ZodString;
        when: z.ZodString;
    }, z.core.$strip>>;
    slot: z.ZodOptional<z.ZodEnum<{
        main: "main";
        left: "left";
        right: "right";
        top: "top";
        bottom: "bottom";
        aside: "aside";
    }>>;
}, z.core.$strip>;
export declare const chartProps: z.ZodObject<{
    kind: z.ZodEnum<{
        bar: "bar";
        line: "line";
    }>;
    labels: z.ZodArray<z.ZodString>;
    series: z.ZodArray<z.ZodObject<{
        id: z.ZodOptional<z.ZodString>;
        name: z.ZodString;
        values: z.ZodArray<z.ZodNumber>;
    }, z.core.$strip>>;
    title: z.ZodOptional<z.ZodString>;
    slot: z.ZodOptional<z.ZodEnum<{
        main: "main";
        left: "left";
        right: "right";
        top: "top";
        bottom: "bottom";
        aside: "aside";
    }>>;
}, z.core.$strip>;
export declare const analogyProps: z.ZodObject<{
    concept: z.ZodString;
    like: z.ZodString;
    because: z.ZodString;
    slot: z.ZodOptional<z.ZodEnum<{
        main: "main";
        left: "left";
        right: "right";
        top: "top";
        bottom: "bottom";
        aside: "aside";
    }>>;
}, z.core.$strip>;
export declare const noteProps: z.ZodObject<{
    text: z.ZodString;
    tone: z.ZodDefault<z.ZodEnum<{
        info: "info";
        warn: "warn";
        tip: "tip";
    }>>;
    slot: z.ZodOptional<z.ZodEnum<{
        main: "main";
        left: "left";
        right: "right";
        top: "top";
        bottom: "bottom";
        aside: "aside";
    }>>;
}, z.core.$strip>;
export declare const htmlProps: z.ZodObject<{
    html: z.ZodString;
    height: z.ZodOptional<z.ZodNumber>;
    slot: z.ZodOptional<z.ZodEnum<{
        main: "main";
        left: "left";
        right: "right";
        top: "top";
        bottom: "bottom";
        aside: "aside";
    }>>;
}, z.core.$strip>;
export declare const iconProps: z.ZodObject<{
    name: z.ZodString;
    label: z.ZodString;
    slot: z.ZodOptional<z.ZodEnum<{
        main: "main";
        left: "left";
        right: "right";
        top: "top";
        bottom: "bottom";
        aside: "aside";
    }>>;
}, z.core.$strip>;
/** A real picture: the teacher names what to show, the server finds a freely licensed one (never a URL). */
export declare const imageProps: z.ZodObject<{
    subject: z.ZodOptional<z.ZodString>;
    query: z.ZodString;
    caption: z.ZodString;
    icon: z.ZodOptional<z.ZodString>;
    slot: z.ZodOptional<z.ZodEnum<{
        main: "main";
        left: "left";
        right: "right";
        top: "top";
        bottom: "bottom";
        aside: "aside";
    }>>;
}, z.core.$strip>;
/** A picture the server found for an image component. */
export interface BoardImage {
    /** Its public https address (Wikimedia, or a site Openverse found it on), loaded by the browser directly. */
    url: string;
    width: number;
    height: number;
    title: string;
    /** Author and licence, shown under the picture. */
    credit: string;
    /** The picture's page on the site it comes from. */
    source: string;
}
export declare const componentSchemas: {
    readonly title: z.ZodObject<{
        text: z.ZodString;
        subtitle: z.ZodOptional<z.ZodString>;
        slot: z.ZodOptional<z.ZodEnum<{
            main: "main";
            left: "left";
            right: "right";
            top: "top";
            bottom: "bottom";
            aside: "aside";
        }>>;
    }, z.core.$strip>;
    readonly bullets: z.ZodObject<{
        items: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            text: z.ZodString;
        }, z.core.$strip>>;
        slot: z.ZodOptional<z.ZodEnum<{
            main: "main";
            left: "left";
            right: "right";
            top: "top";
            bottom: "bottom";
            aside: "aside";
        }>>;
    }, z.core.$strip>;
    readonly diagram: z.ZodObject<{
        nodes: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            label: z.ZodString;
            icon: z.ZodOptional<z.ZodString>;
            group: z.ZodOptional<z.ZodString>;
        }, z.core.$strip>>;
        edges: z.ZodDefault<z.ZodArray<z.ZodObject<{
            from: z.ZodString;
            to: z.ZodString;
            label: z.ZodOptional<z.ZodString>;
        }, z.core.$strip>>>;
        direction: z.ZodDefault<z.ZodEnum<{
            LR: "LR";
            TB: "TB";
        }>>;
        slot: z.ZodOptional<z.ZodEnum<{
            main: "main";
            left: "left";
            right: "right";
            top: "top";
            bottom: "bottom";
            aside: "aside";
        }>>;
    }, z.core.$strip>;
    readonly sequence: z.ZodObject<{
        actors: z.ZodArray<z.ZodString>;
        messages: z.ZodArray<z.ZodObject<{
            id: z.ZodOptional<z.ZodString>;
            from: z.ZodString;
            to: z.ZodString;
            text: z.ZodString;
        }, z.core.$strip>>;
        actorLabels: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
        slot: z.ZodOptional<z.ZodEnum<{
            main: "main";
            left: "left";
            right: "right";
            top: "top";
            bottom: "bottom";
            aside: "aside";
        }>>;
    }, z.core.$strip>;
    readonly code: z.ZodObject<{
        lang: z.ZodString;
        code: z.ZodString;
        title: z.ZodOptional<z.ZodString>;
        slot: z.ZodOptional<z.ZodEnum<{
            main: "main";
            left: "left";
            right: "right";
            top: "top";
            bottom: "bottom";
            aside: "aside";
        }>>;
    }, z.core.$strip>;
    readonly math: z.ZodObject<{
        steps: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            tex: z.ZodString;
        }, z.core.$strip>>;
        slot: z.ZodOptional<z.ZodEnum<{
            main: "main";
            left: "left";
            right: "right";
            top: "top";
            bottom: "bottom";
            aside: "aside";
        }>>;
    }, z.core.$strip>;
    readonly compare: z.ZodObject<{
        columns: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            title: z.ZodString;
            points: z.ZodArray<z.ZodString>;
        }, z.core.$strip>>;
        slot: z.ZodOptional<z.ZodEnum<{
            main: "main";
            left: "left";
            right: "right";
            top: "top";
            bottom: "bottom";
            aside: "aside";
        }>>;
    }, z.core.$strip>;
    readonly timeline: z.ZodObject<{
        events: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            label: z.ZodString;
            when: z.ZodString;
        }, z.core.$strip>>;
        slot: z.ZodOptional<z.ZodEnum<{
            main: "main";
            left: "left";
            right: "right";
            top: "top";
            bottom: "bottom";
            aside: "aside";
        }>>;
    }, z.core.$strip>;
    readonly chart: z.ZodObject<{
        kind: z.ZodEnum<{
            bar: "bar";
            line: "line";
        }>;
        labels: z.ZodArray<z.ZodString>;
        series: z.ZodArray<z.ZodObject<{
            id: z.ZodOptional<z.ZodString>;
            name: z.ZodString;
            values: z.ZodArray<z.ZodNumber>;
        }, z.core.$strip>>;
        title: z.ZodOptional<z.ZodString>;
        slot: z.ZodOptional<z.ZodEnum<{
            main: "main";
            left: "left";
            right: "right";
            top: "top";
            bottom: "bottom";
            aside: "aside";
        }>>;
    }, z.core.$strip>;
    readonly analogy: z.ZodObject<{
        concept: z.ZodString;
        like: z.ZodString;
        because: z.ZodString;
        slot: z.ZodOptional<z.ZodEnum<{
            main: "main";
            left: "left";
            right: "right";
            top: "top";
            bottom: "bottom";
            aside: "aside";
        }>>;
    }, z.core.$strip>;
    readonly note: z.ZodObject<{
        text: z.ZodString;
        tone: z.ZodDefault<z.ZodEnum<{
            info: "info";
            warn: "warn";
            tip: "tip";
        }>>;
        slot: z.ZodOptional<z.ZodEnum<{
            main: "main";
            left: "left";
            right: "right";
            top: "top";
            bottom: "bottom";
            aside: "aside";
        }>>;
    }, z.core.$strip>;
    readonly html: z.ZodObject<{
        html: z.ZodString;
        height: z.ZodOptional<z.ZodNumber>;
        slot: z.ZodOptional<z.ZodEnum<{
            main: "main";
            left: "left";
            right: "right";
            top: "top";
            bottom: "bottom";
            aside: "aside";
        }>>;
    }, z.core.$strip>;
    readonly icon: z.ZodObject<{
        name: z.ZodString;
        label: z.ZodString;
        slot: z.ZodOptional<z.ZodEnum<{
            main: "main";
            left: "left";
            right: "right";
            top: "top";
            bottom: "bottom";
            aside: "aside";
        }>>;
    }, z.core.$strip>;
    readonly image: z.ZodObject<{
        subject: z.ZodOptional<z.ZodString>;
        query: z.ZodString;
        caption: z.ZodString;
        icon: z.ZodOptional<z.ZodString>;
        slot: z.ZodOptional<z.ZodEnum<{
            main: "main";
            left: "left";
            right: "right";
            top: "top";
            bottom: "bottom";
            aside: "aside";
        }>>;
    }, z.core.$strip>;
};
export type ComponentName = keyof typeof componentSchemas;
export declare const COMPONENT_NAMES: ComponentName[];
export type ComponentProps<C extends ComponentName> = z.output<(typeof componentSchemas)[C]>;
export type AnyComponentProps = {
    [C in ComponentName]: ComponentProps<C>;
}[ComponentName];
/** One line descriptions used to generate the prompt's component catalog. */
export declare const COMPONENT_DOCS: Record<ComponentName, string>;
/** Ids inside a component's props that cues can target. */
export declare function targetIdsOf(c: string, props: Record<string, any>): string[];

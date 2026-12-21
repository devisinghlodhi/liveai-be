export interface Fixture { id: string; title: string; ndjson: string }
export type FixtureId = "aside-hi" | "aside-why" | "binary-search" | "broken" | "chat-hello" | "components-tour" | "dns-hi" | "dns" | "pythagoras" | "rest-vs-graphql" | "seasons";
export declare const fixtures: Record<FixtureId, Fixture>;
export declare const fixtureIds: FixtureId[];
export declare function getFixture(id: string): Fixture | undefined;
export declare const plans: Record<"plan-en" | "plan-hi", string>;

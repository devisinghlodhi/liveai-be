import { z } from 'zod';
import { COMPONENT_DOCS, COMPONENT_NAMES, componentSchemas, LIMITS } from './components.js';
import { CUE_ACTIONS, LAYOUTS } from './events.js';
/** Compact TypeScript-like description of a zod object, generated from the schema itself. */
function describe(schema) {
    const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
    return render(json);
}
function render(s) {
    if (!s || typeof s !== 'object')
        return 'any';
    if (s.enum)
        return s.enum.map((v) => JSON.stringify(v)).join('|');
    if (s.anyOf)
        return s.anyOf.map(render).join('|');
    switch (s.type) {
        case 'string':
            return 'string';
        case 'number':
        case 'integer':
            return 'number';
        case 'boolean':
            return 'boolean';
        case 'array': {
            const lim = s.maxItems ? ` (max ${s.maxItems})` : '';
            return `${render(s.items)}[]${lim}`;
        }
        case 'object': {
            if (!s.properties)
                return 'object';
            const req = new Set(s.required ?? []);
            const fields = Object.entries(s.properties)
                .filter(([k]) => k !== 'slot')
                .map(([k, v]) => `${k}${req.has(k) ? '' : '?'}: ${render(v)}`);
            return `{ ${fields.join(', ')} }`;
        }
        default:
            return 'any';
    }
}
/** The component catalog section of the system prompt, generated from the zod schemas. */
export function componentCatalog() {
    return COMPONENT_NAMES.map((c) => `- "${c}": props ${describe(componentSchemas[c])}\n  ${COMPONENT_DOCS[c]}`).join('\n');
}
export function protocolCheatSheet() {
    return [
        `Layouts: ${LAYOUTS.join(', ')}. Slots: main, left, right, top, bottom (set props.slot, or leave it out).`,
        `Cue actions: ${CUE_ACTIONS.join(', ')}.`,
        `Limits: ${LIMITS.scenesMax} scenes, ${LIMITS.diagramNodesMax} diagram nodes, ${LIMITS.bulletsMax} bullets, ${LIMITS.codeLinesMax} code lines, outline ${LIMITS.outlineMin}-${LIMITS.outlineMax} items.`,
    ].join('\n');
}
//# sourceMappingURL=catalog.js.map
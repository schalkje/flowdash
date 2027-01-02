//////////////////////////////////////////////////////////////
//
// Demo: equal-widths
// Node Type: lane
// Features: nodes in a lane that are equally wide, and the options for it
//

const node = (id, label, more = {}) => ({ id, label, type: 'Node', state: 'Ready', ...more });
const box = (type, id, label, children = []) => ({ id, label, type, state: 'Ready', children });

export const demoData = {
  metadata: {
    name: 'equal-widths',
    nodeType: 'lane',
    features: ['Equal widths', 'Nested lanes', 'Options for the dashboard and for one lane'],
    description: 'Nodes in a lane are as wide as the lane, also in nested lanes',
  },

  settings: {
    showCenterMark: false,
    showConnectionPoints: false,
    equalLaneWidths: true,
  },

  nodes: [
    box('Columns', 'columns', 'Equal widths in a lane', [
      box('Lane', 'rectangles', 'Labels', [
        node('short', 'Short'),
        node('medium', 'A medium label'),
        node('long', 'The longest label in this lane'),
        node('fixed', 'Fixed size', { width: 110, layout: { layoutMode: 'fixed-size' } }),
        { id: 'circle', label: 'C', type: 'circle', state: 'Ready' },
      ]),
      box('Lane', 'outer', 'Nested lanes', [
        node('source', 'Source'),
        box('Lane', 'inner', 'Inner lane', [
          node('extract', 'Extract'),
          node('check', 'Check the quality of the data'),
        ]),
        box('Lane', 'deep', 'Lane in a lane', [
          box('Lane', 'deepest', 'And one more', [node('clean', 'Clean'), node('store', 'Store')]),
        ]),
      ]),
      box('Lane', 'containers', 'Other containers', [
        node('start', 'Start'),
        box('Columns', 'pair', 'Columns', [node('left', 'Left'), node('right', 'Right')]),
        box('Adapter', 'adapter', 'Adapter'),
        box('Foundation', 'foundation', 'Foundation'),
        box('Mart', 'mart', 'Mart'),
      ]),
    ]),
  ],

  edges: [
    { source: 'long', target: 'source', state: 'Ready' },
    { source: 'store', target: 'start', state: 'Ready' },
  ],
};

# Lane Node - Equal Widths Demo

Nodes in a lane are as wide as the lane. This also holds for nested lanes and for the frames of other containers. Circles and nodes with `layoutMode: 'fixed-size'` keep their size.

## What to try

- **All lanes (setting):** `settings.equalLaneWidths`, for the whole dashboard. The Settings panel of every demo has it too.
- **Lane "Labels" (its layout):** `layout.equalWidths` of one lane. It goes before the setting.
- **Longer label:** `redrawText()` on a node, and then `dashboard.relayout(nodeId)`.
- **Add a wide node:** `addNode()` and `removeNode()` in a nested lane. The lanes around it follow.
- **Fold and unfold** a container with the button in its title.

## Related Documentation

- [Lane Node Documentation](../../../dashboard/documentation/nodes/lane-node.md)
- [Settings](../../../dashboard/documentation/settings.md)

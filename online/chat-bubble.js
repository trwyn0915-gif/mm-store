export function clearPreviousChatBubbles(record) {
  const group = record?.group;
  if (!group || !Array.isArray(group.children)) return 0;

  let removed = 0;
  for (const child of [...group.children]) {
    if (child?.userData?.mmWorldChatBubble || child === record.chatBubble) {
      group.remove(child);
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      for (const material of materials) {
        material?.map?.dispose?.();
        material?.dispose?.();
      }
      removed += 1;
    }
  }

  record.chatBubble = null;
  record.chatBubbleExpiresAt = 0;
  return removed;
}

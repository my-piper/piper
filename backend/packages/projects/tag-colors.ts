import mongo from "app/mongo";
import { DataError } from "types/errors";
import { TAG_COLORS, TagColor, TagColorName } from "models/tag-color";
import { User } from "models/user";
import { checkEditor } from "utils/roles";
import { listAvailableTags } from "packages/projects/list-available-tags";

/**
 * The colours set by hand for the tags of the Projects the user may open;
 * colours of other tags stay hidden so their names don't leak. Archived
 * Projects count: their tags keep their colours while they are shown.
 */
export async function listTagColors(currentUser: User): Promise<TagColor[]> {
  const tags = await listAvailableTags(currentUser, { archived: true });
  if (tags.length === 0) {
    return [];
  }

  const records = await mongo.tagColors.find({ _id: { $in: tags } }).toArray();
  return records
    .filter(({ color }) => (TAG_COLORS as readonly string[]).includes(color))
    .map(
      ({ _id, color }) =>
        new TagColor({ tag: _id, color: color as TagColorName })
    );
}

/**
 * Sets the colour of a tag on the whole instance, or with `null` gives it
 * back its automatic colour. Editors and admins only, and only for a tag of
 * a Project they may open.
 */
export async function setTagColor(
  currentUser: User,
  { tag, color }: { tag: string; color: string | null }
): Promise<TagColor> {
  checkEditor(currentUser);
  if (color !== null && !(TAG_COLORS as readonly string[]).includes(color)) {
    throw new DataError("Unknown tag colour");
  }
  const tags = await listAvailableTags(currentUser, { archived: true });
  if (!tags.includes(tag)) {
    throw new DataError("Unknown tag");
  }

  if (color === null) {
    await mongo.tagColors.deleteOne({ _id: tag });
    return new TagColor({ tag, color: null });
  }

  await mongo.tagColors.updateOne(
    { _id: tag },
    { $set: { color } },
    { upsert: true }
  );
  return new TagColor({ tag, color: color as TagColorName });
}

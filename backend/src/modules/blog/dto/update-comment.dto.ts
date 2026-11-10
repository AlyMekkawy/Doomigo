import { CreateCommentDto } from './create-comment.dto';

// BLG-07: editing a comment follows the same rules as writing one (BLG-05):
// trimmed, non-empty, at most 500 characters.
export class UpdateCommentDto extends CreateCommentDto {}

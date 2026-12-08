// A block as one readable line, for lists that point back at it (Contents, Comments).
import type { BlockRow } from '@/core/db/schema';
import { plainText } from '@/core/editor/marks';

export function blockLabel(b: BlockRow): string {
  const t = plainText(b.text ?? '').trim();
  if (t) return t;
  const p = b.props ?? {};
  switch (b.type) {
    case 'code': return (p.filename as string) || 'Code';
    case 'image': return (p.caption as string) || 'Image';
    case 'video': return (p.caption as string) || (p.provider ? `${p.provider} video` : 'Video');
    case 'table': return 'Table';
    case 'bulleted':
    case 'numbered': return (p.items as string[] | undefined)?.[0] || 'List';
    case 'divider': return '———';
    case 'bookmark': return (p.title as string) || 'Bookmark';
    default: return b.type.charAt(0).toUpperCase() + b.type.slice(1);
  }
}

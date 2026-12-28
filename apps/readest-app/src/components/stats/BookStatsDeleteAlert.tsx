import React from 'react';
import Alert from '@/components/Alert';
import ModalPortal from '@/components/ModalPortal';
import { useTranslation } from '@/hooks/useTranslation';
import type { StatisticsDb } from '@/services/statistics/statisticsDb';
import type { StatBook } from '@/types/statistics';
import { eventDispatcher } from '@/utils/event';

interface BookStatsDeleteAlertProps {
  db: StatisticsDb;
  /** One entry, or several checked at once (#7812). */
  books: StatBook[];
  onClose: () => void;
  onDone: () => void;
}

/**
 * Confirms, then deletes books' reading statistics (#7494): on every device
 * when stats sync is on, otherwise on this one.
 */
const BookStatsDeleteAlert: React.FC<BookStatsDeleteAlertProps> = ({
  db,
  books,
  onClose,
  onDone,
}) => {
  const _ = useTranslation();

  const handleConfirm = async () => {
    try {
      for (const book of books) await db.deleteBook(book.bookMd5);
      onDone();
    } catch (err) {
      console.error('Failed to change reading statistics:', err);
      eventDispatcher.dispatch('toast', {
        type: 'error',
        message: _('Failed to delete reading statistics'),
      });
    }
    onClose();
  };

  const many = books.length > 1;
  const message = many
    ? _('Their reading time is removed from this device. This can’t be undone.')
    : _('Its reading time is removed from this device. This can’t be undone.');
  return (
    <ModalPortal>
      <Alert
        title={
          many
            ? _('Delete the reading statistics of {{count}} books?', { count: books.length })
            : _('Delete the reading statistics of “{{title}}”?', { title: books[0]!.title })
        }
        message={message}
        confirmLabel={_('Delete')}
        confirmButtonClassName='btn-error'
        onCancel={onClose}
        onConfirm={handleConfirm}
      />
    </ModalPortal>
  );
};

export default BookStatsDeleteAlert;

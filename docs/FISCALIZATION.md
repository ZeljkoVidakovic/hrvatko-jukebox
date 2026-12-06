# Fiscalization

Hrvatko Jukebox does not issue fiscal receipts and does not talk to the Croatian fiscalization service. It keeps an append-only ledger of charges and payments in minor currency units so the staff can see who owes what at the end of the night.

- Prices are gross integers. There is no VAT breakdown.
- `external_receipt_no` on a payment is a note you type, usually the number from the certified POS. The app does not check it.
- Bills, the PDF report, and the table QR sheet say: Not a fiscal receipt — Ovo nije fiskalni račun. The PDF also says: Not a fiscal document — Ovo nije fiskalni dokument.
- Closing an event can write off an unpaid balance. That is a staff note, not a fiscal void.
- Backups are SQLite files in the data directory `backups/`. Restore by stopping the host and replacing the database with a backup file. Do not restore over a running process.

Take the report totals to the cash register that is allowed to fiscalize the sale.

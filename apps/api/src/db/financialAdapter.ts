import { withTransaction } from './pool.js';
export const postJournal = async (client:any, journal:any, actorId:string) => {
 const prior=await client.query('SELECT id FROM journal_entries WHERE source_type=$1 AND source_id=$2 FOR UPDATE',[journal.sourceType,journal.sourceId]);
 if(prior.rowCount) return {id:prior.rows[0].id,duplicate:true};
 const accounts=await client.query('SELECT code FROM chart_accounts WHERE active=true AND code=ANY($1::text[])',[journal.lines.map((l:any)=>l.accountCode)]);
 if(accounts.rowCount!==new Set(journal.lines.map((l:any)=>l.accountCode)).size) throw new Error('JOURNAL_ACCOUNT_UNKNOWN');
 const entry=await client.query(`INSERT INTO journal_entries(source_type,source_id,entry_date,description,total_debit,total_credit,status,created_by) VALUES($1,$2,$3,$4,$5,$6,'posted',$7) RETURNING id`,[journal.sourceType,journal.sourceId,journal.date,journal.description,journal.totalDebit,journal.totalCredit,actorId]);
 for(const line of journal.lines) await client.query('INSERT INTO journal_lines(entry_id,account_code,debit,credit,memo) VALUES($1,$2,$3,$4,$5)',[entry.rows[0].id,line.accountCode,line.debit,line.credit,line.memo]);
 return {id:entry.rows[0].id,duplicate:false};
};
export const postJournalTransaction = async (journal:any, actorId:string) => withTransaction(async client => postJournal(client, journal, actorId));

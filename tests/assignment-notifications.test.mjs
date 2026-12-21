import test from 'node:test';
import assert from 'node:assert/strict';
import {assignmentNotifications} from '../src/notifications.mjs';
const ticket={id:'ticket-1',number:12,subject:'Demande',assignee_id:'person-1'};
const event=(id,actor,newValue,date='2026-12-20T10:00:00Z')=>({id,ticket_id:'ticket-1',event_type:'assignment',actor_id:actor,new_value:newValue,created_at:date});
test('alerts current assignee about another user’s assignment',()=>{
 const results=assignmentNotifications([event(1,'admin','person-1')],[ticket],'person-1');
 assert.equal(results.length,1);assert.equal(results[0].ticketNumber,'TK-12');assert.equal(results[0].id,'1');
});
test('does not notify the author, old assignees, or unrelated events',()=>{
 assert.deepEqual(assignmentNotifications([event(1,'person-1','person-1')],[ticket],'person-1'),[]);
 assert.deepEqual(assignmentNotifications([event(1,'admin','person-1')],[{...ticket,assignee_id:'person-2'}],'person-1'),[]);
 assert.deepEqual(assignmentNotifications([{...event(1,'admin','person-1'),event_type:'status'}],[ticket],'person-1'),[]);
});
test('uses the most recent assignment, including reassignments and equal timestamps',()=>{
 assert.equal(assignmentNotifications([event(1,'admin','person-1'),event(2,'admin','person-2')],[ticket],'person-1').length,0);
 assert.equal(assignmentNotifications([event(2,'admin','person-1'),event(1,'admin','person-2')],[ticket],'person-1')[0].id,'2');
});

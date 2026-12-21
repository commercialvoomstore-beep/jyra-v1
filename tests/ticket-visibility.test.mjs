import test from 'node:test';
import assert from 'node:assert/strict';
import {visibleTickets, personalTicketCounts, canManageAssignments} from '../src/ticket-visibility.mjs';
const rows = [
 {id:'mine1',assigneeId:'me',status:'En cours'},
 {id:'mine2',assigneeId:'me',status:'En attente du client'},
 {id:'mine3',assigneeId:'me',status:'Résolu'},
 {id:'mine4',assigneeId:'me',status:'Fermé'},
 {id:'mine5',assigneeId:'me',status:'Attribué'},
 {id:'other',assigneeId:'other',status:'En cours'},
 {id:'unassigned',assigneeId:null,status:'Nouveau'},
];
test('collaborator only sees currently assigned tickets, including resolved and closed',()=>{
 const mine=visibleTickets(rows,{role:'collaborator',active:true},'me');
 assert.deepEqual(mine.map(t=>t.id),['mine1','mine2','mine3','mine4','mine5']);
 assert.deepEqual(personalTicketCounts(mine),{total:5,inProgress:1,waiting:1,resolved:2});
});
test('admin sees all and absent or inactive profiles fail closed',()=>{
 assert.equal(visibleTickets(rows,{role:'admin',active:true},'admin').length,7);
 assert.deepEqual(visibleTickets(rows,{role:'collaborator',active:false},'me'),[]);
 assert.deepEqual(visibleTickets(rows,null,'me'),[]);
 assert.deepEqual(visibleTickets(rows,{role:'collaborator',active:true},null),[]);
});
test('a transferred ticket no longer appears for the previous owner',()=>{
 const transferred=[{id:'1',assigneeId:'new-owner',status:'En cours'}];
 assert.equal(visibleTickets(transferred,{role:'collaborator',active:true},'old-owner').length,0);
 assert.equal(visibleTickets(transferred,{role:'collaborator',active:true},'new-owner').length,1);
});


test('seuls les administrateurs actifs peuvent voir le contrôle d’attribution',()=>{
 assert.equal(canManageAssignments({role:'admin',active:true}),true);
 assert.equal(canManageAssignments({role:'collaborator',active:true}),false);
 assert.equal(canManageAssignments({role:'admin',active:false}),false);
 assert.equal(canManageAssignments(null),false);
 assert.equal(canManageAssignments(null,true),true);
});

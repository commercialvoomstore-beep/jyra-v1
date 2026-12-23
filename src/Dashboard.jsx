import React from 'react';
import { entityCounts } from './entity-counts.mjs';
import { ticketCounts } from './ticket-filters.mjs';
import { personalTicketCounts } from './ticket-visibility.mjs';
import { ArrowRight, Inbox, Ticket, Clock3, CheckCircle2, UserRoundCheck, Layers3, BarChart3 } from 'lucide-react';

export default function Dashboard({ tickets, categories = [], loading, profile, demo, onView, onOpen, statistics = false, personal = false }) {
  const counts = ticketCounts(tickets);
  const personalCounts = personalTicketCounts(tickets);
  const stats = personal ? [
    {label: 'Total de mes tickets', value: personalCounts.total, detail: 'Tous mes tickets attribués', icon: Ticket, tone: 'purple', action: 'all'},
    {label: 'En cours', value: personalCounts.inProgress, detail: 'Mes tickets en cours', icon: Clock3, tone: 'blue', action: 'status', filter: 'En cours'},
    {label: 'En attente du client', value: personalCounts.waiting, detail: 'Mes tickets en attente', icon: Clock3, tone: 'orange', action: 'status', filter: 'En attente du client'},
    {label: 'Résolus ou fermés', value: personalCounts.resolved, detail: 'Mes tickets terminés', icon: CheckCircle2, tone: 'green', action: 'resolved'},
  ] : [
    {label: 'Total des tickets', value: counts.total, detail: 'Tous les tickets', icon: Ticket, tone: 'purple', action: 'all'},
    {label: 'Non attribués', value: counts.unassigned, detail: 'À prendre en charge', icon: Inbox, tone: 'orange', action: 'unassigned'},
    {label: 'Tickets attribués', value: counts.assigned, detail: 'Avec un responsable', icon: UserRoundCheck, tone: 'teal', action: 'assigned'},
    {label: 'En cours', value: counts.inProgress, detail: 'Tickets en traitement', icon: Clock3, tone: 'blue', action: 'processing'},
    {label: 'Résolus', value: counts.resolved, detail: 'Tickets résolus ou fermés', icon: CheckCircle2, tone: 'green', action: 'resolved'},
  ];
  const statusGroups = ['Nouveau','Attribué','En cours','En attente du client','Résolu','Fermé'];
  const entities = entityCounts(tickets, categories);
  const recent = [...tickets].sort((a,b)=>new Date(b.date)-new Date(a.date)).slice(0,5);
  return <div className="overview">
    <div className="overview-heading"><div><div className="eyebrow">{statistics ? 'ANALYSE DE L’ACTIVITÉ' : 'VOTRE ESPACE DE SUPPORT'}</div><h1>{statistics ? 'Statistiques' : `Bonjour${demo ? '' : profile?.display_name ? `, ${profile.display_name}` : ''} 👋`}</h1><p>{statistics ? 'Une lecture simple de vos tickets, sur toute la période.' : 'Voici ce qui se passe dans votre espace de travail.'}</p></div><button className="overview-primary" onClick={()=>onView('all')}>{personal ? 'Voir mes tickets' : 'Voir tous les tickets'} <ArrowRight size={16}/></button></div>
    <div className="overview-notice"><span className="notice-indicator"/><span>{demo ? 'Données de démonstration, enregistrées sur cet appareil.' : 'Données Supabase · L’envoi d’e-mails n’est pas encore disponible.'}</span></div>
    {loading && <p className="loading-label">Chargement des tickets…</p>}
    <div className={'overview-stats'+(personal?' personal-stats':'')}>{stats.map(({label,value,detail,icon:Icon,tone,action,filter})=><button className="overview-stat" key={label} onClick={()=>onView(action,filter)}><div className="overview-stat-top"><span>{label}</span><span className={'overview-icon '+tone}><Icon size={19}/></span></div><strong>{String(value).padStart(2,'0')}</strong><div className="overview-stat-bottom">{detail}<ArrowRight size={14}/></div></button>)}</div>
    <div className="overview-layout"><section className="overview-card distribution"><div className="card-heading"><div><h2>Répartition des tickets</h2><p>Une vue de votre activité par statut</p></div><span className="card-icon"><BarChart3 size={17}/></span></div><div className="status-chart">{statusGroups.map((status,i)=>{const count=tickets.filter(t=>t.status===status).length;return <button key={status} className="chart-row" onClick={()=>onView('status',status)}><span>{status}</span><div className="chart-track"><div className={'chart-fill chart-'+i} style={{width: `${tickets.length ? count/tickets.length*100 : 0}%`}}/></div><b>{count}</b></button>})}</div><div className="card-footnote">Basé sur {tickets.length} ticket{tickets.length!==1?'s':''} au total</div></section>
    <section className="overview-card entities"><div className="card-heading"><div><h2>Demandes par entité</h2><p>{personal ? 'Toutes les entités · mes tickets attribués' : 'Toutes les entités · tickets visibles'}</p></div><span className="card-icon"><Layers3 size={17}/></span></div>{entities.length ? <div className="entity-list" role="region" aria-label="Liste défilante des demandes par entité" tabIndex={0}>{entities.map(([name,count],i)=><button className="entity-row" key={name} onClick={()=>onView('category',name)}><span className={'entity-symbol color-'+(i%5)}>{name.charAt(0)}</span><span className="entity-name">{name}<small>{count} ticket{count!==1?'s':''}</small></span><span className="entity-count">{tickets.length?Math.round(count/tickets.length*100):0}%</span></button>)}</div> : <div className="overview-empty"><Layers3 size={22}/><b>Aucune donnée pour le moment</b><span>Les entités apparaîtront ici dès l’arrivée des tickets.</span></div>}</section></div>
    <section className="overview-card recent-card"><div className="card-heading"><div><h2>Tickets récents</h2><p>Les dernières demandes reçues</p></div><button className="text-link" onClick={()=>onView('all')}>{personal ? 'Voir mes tickets' : 'Voir tous les tickets'} <ArrowRight size={14}/></button></div>{recent.length?<div className="recent-list">{recent.map(t=><button className="recent-row" key={t.id} onClick={()=>onOpen(t.id)}><span className="recent-symbol"><Ticket size={16}/></span><span className="recent-subject"><b>{t.subject}</b><small>{t.number||t.id} · {t.sender}</small></span><span className="recent-category">{t.category}</span><span className="recent-status">{t.status}</span><ArrowRight size={15}/></button>)}</div>:<div className="overview-empty"><Inbox size={24}/><b>Aucun ticket pour le moment</b><span>Les demandes reçues apparaîtront ici une fois la messagerie configurée.</span></div>}</section>
    <div className="overview-end"><Clock3 size={14}/> Données calculées à partir des tickets actuellement chargés · Toutes périodes</div>
  </div>;
}

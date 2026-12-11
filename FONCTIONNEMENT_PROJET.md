# Guide de Fonctionnement — ICT WhatsApp AI CRM

> **Projet** : Plateforme d'automatisation WhatsApp, de qualification IA, de gestion commerciale (Closing) et de reporting pour **Inside Cameroon Tourism (ICT)**.

---

## 1. Vue d'ensemble du projet

**ICT WhatsApp AI CRM** est une application web complète qui connecte le numéro WhatsApp officiel d'Inside Cameroon Tourism à un **agent conversationnel IA** et à un **CRM commercial temps réel**.

Elle couvre tout le cycle de vie d'un prospect, sans perte d'information :
1. **Capture automatique** des messages entrants WhatsApp (campagnes Facebook Ads, site web, contacts directs).
2. **Accueil & Qualification IA 24h/24** (réponses naturelles, identification de l'offre, des dates, du nombre de participants, du budget, et envoi automatique des brochures PDF).
3. **Scoring automatique sur 100 points** pour séparer les curieux froids des vrais prospects qualifiés.
4. **Dispatch intelligent vers les Closers** à partir de **30/100** (B2B à part, offres dédiées, et B2C réparti équitablement à tour de rôle).
5. **Suivi commercial guidé** : Cockpit Closer, To-Do List notifiée en temps réel, journal d'appels, checklist de closing en 6 étapes et relances WhatsApp anti-ban.
6. **Conversion Prospect → Client & Commissions** : validation du montant réellement encaissé en FCFA et calcul automatique des commissions par closer.
7. **Reporting Mensuel & Export Excel (4 onglets)** + **Synchronisation HubSpot CRM** (Pipeline `4352514296`).
8. **Sauvegardes automatiques quotidiennes & Optimisation haute-volumétrie** pour protéger la base de données face à l'afflux de prospects.

---

## 2. Architecture globale & Stack technique

Le projet fonctionne en **monorepo TypeScript** orchestré par **Docker Compose** (`docker-compose.yml`).

```mermaid
flowchart LR
    WA["Client WhatsApp"] <--> EVO["Evolution API v2.3.6<br/>(Passerelle WhatsApp)"]
    EVO <-->|"Webhook & REST"| API["Backend Fastify + TypeScript<br/>(Port 3001)"]
    API <--> AI["Moteur IA<br/>(Gemini / OpenAI / Claude)"]
    API <--> DB["PostgreSQL 16<br/>(Prisma ORM)"]
    API <--> REDIS["Redis 7<br/>(Files BullMQ)"]
    API -->|"Sync asynchrone"| HS["HubSpot CRM<br/>(Pipeline 4352514296)"]
    API <-->|"REST + Socket.IO"| UI["Frontend React + Vite + Tailwind<br/>(Port 3000)"]
    CADDY["Caddy 2<br/>(Reverse Proxy HTTPS)"] --> UI
    CADDY --> API
```

### Services Docker (`docker-compose.yml`)
| Service | Conteneur | Rôle |
| :--- | :--- | :--- |
| **PostgreSQL 16** | `ict-postgres` | Base de données principale (prospects, messages, appels, tâches, comptes, prompts, paramètres) + schéma séparé `evolution`. |
| **Redis 7** | `ict-redis` | Gestion des files d'attente asynchrones (`BullMQ`) pour le traitement IA et la synchronisation HubSpot. |
| **Evolution API** | `ict-evolution-api` | Passerelle WhatsApp Web (connexion par QR Code, réception webhook, envoi de textes et PDF). |
| **Backend API** | `ict-backend` | Serveur Fastify (Node.js 22), Prisma ORM, Socket.IO temps réel, planificateur de relances, notifications tâches et backups. |
| **Frontend Web** | `ict-frontend` | Application React 18 / TypeScript / TailwindCSS / React Query servie par Nginx. |
| **Caddy** | `ict-caddy` | Reverse proxy avec certificats SSL/HTTPS automatiques. |

---

## 3. Parcours complet d'un Prospect (de WhatsApp à la Vente)

### Étape 1 : Réception & Sécurisation du message WhatsApp
Lorsqu'un prospect écrit sur WhatsApp :
- **Evolution API** envoie un webhook à `POST /webhooks/whatsapp`.
- **Anti-doublon strict** : chaque `whatsappMessageId` est contrôlé en base pour ne jamais traiter deux fois le même message.
- **Résolution `@lid`** : si WhatsApp transmet un identifiant masqué (`@lid`), le système tente automatiquement de retrouver le vrai numéro de téléphone via les contacts Evolution API ou le texte du message (`realPhone`).
- **Commandes spéciales** :
  - `STOP` / `Se désabonner` : active l'`optOut` et annule toutes les relances automatiques.
  - `START` / `Reprendre` : réactive le contact.
  - `reset` / `recommencer` / `menu` : réinitialise la conversation (utile pour les tests).
- **Prise de main humaine (`aiDisabled`)** : si un closer ou un admin reprend manuellement la conversation dans le chat, l'IA se met en pause sur ce prospect pour ne pas interférer.

### Étape 2 : Mémoire de session & Qualification IA
- **TTL de session (`SESSION_TTL_MINUTES`, défaut `120 min`)** : si un prospect revient après plus de 2 heures d'inactivité (ou après un changement de prompt actif), le contexte conversationnel repart proprement sans mélanger d'anciens sujets, tout en conservant sa fiche CRM intacte.
- **Moteur IA multi-fournisseurs** (`apps/backend/src/modules/agent/agent.service.ts`) :
  - Utilise **Google Gemini** par défaut (avec bascule automatique entre modèles si un quota est atteint), puis fallback vers OpenAI, Anthropic ou un moteur heuristique local pour garantir 0 panne.
  - Retourne un JSON structuré validé par Zod : réponse WhatsApp, offre identifiée (`recommended_offer`), type de client (`customer_type`), nombre de participants, date souhaitée, budget, montant estimé, statut B2B/VIP, objections et déclenchement éventuel d'un catalogue PDF (`send_catalog`).
- **Envoi automatique de brochures PDF** : si le prospect demande un programme ou un catalogue, le backend envoie automatiquement le bon document PDF sur WhatsApp après 1,2 seconde.

### Étape 3 : Système de Scoring (0 à 100 points)
Le score est calculé automatiquement dans `apps/backend/src/modules/scoring/scoring.service.ts` :

| Critère | Barème |
| :--- | :--- |
| **Type de client** | Entreprise (`+20`), ONG/École (`+18`), Groupe (`+15`), Couple/Famille (`+10`), Particulier (`+5`) |
| **Participants** | ≥ 31 pers (`+20`), 11–30 (`+15`), 3–10 (`+10`), 1–2 (`+5`) |
| **Date souhaitée** | Date précise (`+15`), période vague (`+10`) |
| **Intention d'achat** | Veut réserver (`+25`), Demande prix (`+15`), Intéressé (`+10`), Information (`+5`) |
| **Niveau d'interaction** | Fournit toutes les infos (`+20`), Dialogue actif (`+10`), Répond peu (`+5`) |

**Règles métier ICT importantes :**
- **Score `10/100` (`Prospect froid` / `Nurturing`)** : un prospect qui envoie juste un premier message générique (*"Bonjour ! Puis-je en savoir plus ?"*) **sans nommer aucun produit ni donner de critère** reste strictement à `10/100`.
- **Score `20/100`** : atteint dès que le prospect nomme au moins l'offre qui l'intéresse (ex. *Île Eding*, *Kribi*, *AVIP*, *Inside School*, *Sourcing Turquie*), mais sans encore donner date/participants/budget.
- **Statuts de qualification** :
  - `0 – 29` (`< 30`) : **Prospect froid** (`Nurturing`)
  - `30 – 60` : **Prospect tiède** (`Continuer qualification` + dispatch closer)
  - `61 – 79` : **Prospect qualifié** (`Landing Page`)
  - `80 – 100` (`≥ 80`) : **Opportunité chaude** (`Conseiller humain` + alerte prioritaire en temps réel)

---

## 4. Dispatch Automatique vers les Closers (Seuil 30/100)

Pour éviter de noyer les closers sous les curieux qui disent simplement *"Bonjour"*, le système applique une **règle stricte** (`whatsapp.service.ts` & `closing.service.ts`) :

1. **En dessous de `30/100` (`10%` ou `20%`)** :
   - **Aucun dispatch closer** et **aucune tâche d'appel** ne sont déclenchés.
   - L'IA poursuit seule la qualification.
2. **Dès que le prospect atteint `≥ 30/100`** :
   - Le moteur d'attribution automatique en **3 niveaux** se déclenche :
     1. **Clients B2B à part (`B2B_ONLY`)** : Entreprises, Écoles, ONG, Administrations, Team Building, Inside School, Sourcing Turquie → attribués exclusivement au closer B2B (**Patrick**).
     2. **Offres dédiées (`SPECIFIC_OFFERS`)** : si un closer possède une offre spécifique configurée → attribué en priorité à ce spécialiste.
     3. **Clients B2C généraux (`GENERAL`)** : tous les autres particuliers/couples/familles/groupes → répartis équitablement à tour de rôle (**Round-Robin**) entre les closers B2C actifs (**Laila**, **Amsa**, **Carelle**).
   - **Réorientation intelligente** : si un prospect a d'abord été attribué en B2C puis révèle au message suivant qu'il représente une entreprise ou une école (et qu'aucun appel n'a encore été passé), il est automatiquement transféré vers le closer B2B avec ses tâches.
   - **Tâche de 1er appel unique** : le système crée **une seule fois** la tâche `📞 Passer le 1er appel de qualification` (échéance sous 2h) et notifie le closer concerné en temps réel.

---

## 5. Rôles, Cloisonnement & Comptes Pré-provisionnés

L'application dispose de **2 niveaux d'accès** strictement isolés côté Backend (API + Socket.IO) et côté Frontend :

| Fonctionnalité | Admin / Direction (`admin`) | Closer Commercial (`agent`) |
| :--- | :---: | :---: |
| **Tableau de bord** | Vue globale entreprise + classement closers | **Mon Cockpit Closer** (tâches du jour, appels à passer, commissions) |
| **Prospects & Conversations** | Tous les prospects & conversations | **Uniquement son portefeuille attribué** |
| **To-Do List & Appels** | Supervision de toute l'équipe | **Uniquement ses tâches & appels** |
| **Reporting Mensuel & Excel** | Global + comparatif par closer | **Son propre bilan mensuel** |
| **Relances Clients** | Toutes les relances + configuration globale | **Uniquement les relances de ses prospects** |
| **Simulateur Bot / Paramètres / QR WhatsApp / Backups** | Accès complet | **Interdit (masqué et bloqué côté API)** |

> **Sécurité connexion** : la page `/login` ne contient aucun bouton de connexion démo afin de protéger l'accès administrateur.

### Comptes créés automatiquement au démarrage (`server.ts`)
- **Direction / Admins** :
  - `admin@ict.cm` — Directeur ICT (Admin)
  - `direction@ict.cm` — Direction Générale ICT
- **Closers Commerciaux** :
  - `laila@ict.cm` — Laila SOUMOU (`GENERAL` — B2C Tour de rôle)
  - `amsa@ict.cm` — AMSA DJOUHONG (`GENERAL` — B2C Tour de rôle)
  - `carelle@ict.cm` — CARELLE (`GENERAL` — B2C Tour de rôle)
  - `patrick@ict.cm` — Patrick (`B2B_ONLY` — B2B Exclusif)

> Note : la suppression d'un compte closer depuis **Paramètres** ne supprime **jamais** ses prospects ; ceux-ci passent simplement en *"Non attribué"* et peuvent être redistribués en 1 clic.

---

## 6. Outils de Closing, Appels, To-Do List & Commissions

### A. Suivi des Appels & Communications (`CallLog`)
Depuis la fiche d'un prospect (`/leads/:id`), le closer enregistre chaque appel ou échange :
- **Canal** : Appel sortant, Appel WhatsApp, Appel entrant, Rendez-vous, Note interne.
- **Résultat** : Intéressé, À rappeler, Objection, Pas de réponse, Injoignable, Gagné, Perdu.
- **Compte-rendu & Rappel automatique** : si le prospect ne répond pas ou demande à être rappelé, une tâche de rappel est automatiquement ajoutée à la To-Do List du closer.

### B. Checklist Guidée en 6 Étapes (`closingChecklist`)
Chaque fiche prospect possède une feuille de route standardisée jusqu'à la vente :
1. Premier appel de prise de contact effectué
2. Offre, date et nombre de participants confirmés
3. Catalogue PDF / Proposition tarifaire envoyée
4. Appel de suivi & levée des objections effectué
5. Accord de réservation & mode de paiement validés
6. Paiement encaissé & Prospect converti en Client

### C. To-Do List & Notifications Temps Réel (`CloserTask`)
- Page dédiée **`/tasks`** filtrable par statut (*En retard*, *Aujourd'hui*, *À venir*, *Terminées*).
- **Cloche de notifications** dans la barre supérieure + bandeau temps réel (auto-fermé après 6s).
- Une tâche de fond vérifie toutes les **60 secondes** les rappels arrivés à échéance et pousse un événement Socket.IO (`closer:notification`) au closer concerné.

### D. Conversion Prospect → Client & Commissions
- Le closer ou l'admin clique sur **« Convertir en Client »** (`POST /api/leads/:id/convert-client`).
- Il saisit le **montant réellement encaissé en FCFA** (`closedAmount`, qui peut différer du montant estimé initial `estimatedAmount`), le mode/référence de paiement et l'offre finale.
- La **commission** est calculée automatiquement selon le taux personnalisé du closer ou le taux global configuré dans **Paramètres** (par défaut `5%`).
- Les **5 KPIs temps réel** se mettent à jour instantanément : Prospects attribués, Ventes conclues, Taux de conversion %, CA réalisé vs estimé, Commissions acquises.

---

## 7. Reporting Mensuel & Export Excel

La page **`/reports`** (`apps/backend/src/modules/leads/reporting.service.ts`) permet à la Direction et aux Closers de piloter l'activité mois par mois :
- Sélecteur de mois avec comparaison **Mois vs Mois précédent (MoM %)**.
- Répartition des résultats d'appels, taux de réalisation de la To-Do List, top offres vendues et classement complet des closers.
- **Export Excel multi-onglets (`.xlsx`)** via `GET /api/reports/monthly/export` comprenant 4 feuilles :
  1. Synthèse mensuelle
  2. Performance par Closer
  3. Détail des ventes & clients convertis
  4. Journal des appels & tâches du mois

---

## 8. Synchronisation HubSpot CRM

Le module `apps/backend/src/modules/hubspot/hubspot.pipeline.ts` synchronise automatiquement les contacts et les transactions (Deals) dans le pipeline HubSpot **`4352514296`** :

| Clé interne | Étape HubSpot | ID HubSpot |
| :--- | :--- | :---: |
| `NOUVELLE_DEMANDE` | Nouvelle demande | `6443559115` |
| `A_QUALIFIER` | À qualifier | `6443559116` |
| `QUALIFIEE` | Qualifiée | `6443559117` |
| `OFFRE_ENVOYEE` | Offre envoyée | `6443559118` |
| `ACCORD_PAIEMENT_ATTENDU` | Accord / Paiement attendu | `6443559119` |
| `GAGNEE` | Gagnée | `6443559120` |
| `PERDUE` | Perdue | `6443559121` |

Le moteur intègre :
- Verrouillage anti-doublon (`CommercialRequest`),
- Retry automatique avec backoff exponentiel sur erreurs réseau / HTTP 429 / 5xx,
- Détection des modifications manuelles faites directement dans HubSpot (`manual_override`) pour ne pas écraser le travail d'un commercial.

---

## 9. Sauvegardes Automatiques (Backups) & Haute-Volumétrie

Conçu pour encaisser un fort volume de campagnes WhatsApp sans perte de données ni ralentissement (`apps/backend/src/modules/settings/backup.service.ts`) :

1. **Sauvegarde automatique chaque nuit à 02h00** : archive compressée (`.json.gz`) stockée dans le volume Docker persistant `backups_data:/app/backups`, incluant tous les prospects, clients, messages, appels, tâches, relances, comptes, prompts et paramètres.
2. **Rotation intelligente anti-saturation disque** : conserve les **14 dernières sauvegardes quotidiennes** + **1 archive mensuelle** (créée le 1er du mois) et supprime automatiquement les plus anciennes.
3. **Gestion depuis Paramètres (Admin uniquement)** :
   - Jauge temps réel : poids SQL, nombre de prospects (dont qualifiés ≥ 30%), clients, messages, appels/tâches et taille des archives.
   - **Sauvegarder maintenant**, **Télécharger sur PC (.json.gz)**, **Restaurer (non-destructif)** et **Optimiser & Purger le bruit** (crée une sauvegarde préalable avant de purger les vieux logs > 90j et, en option, les anciens messages de prospects froids abandonnés).
4. **Index SQL haute-volumétrie** (`schema.prisma` / `schema.postgres.prisma`) : index composites sur `Message(leadId, createdAt)`, `Lead(assignedAgentId, qualificationScore)`, `Lead(isClient, convertedAt)`, `Lead(createdAt)` et `AuditLog(createdAt)`.

---

## 10. Structure du code

```text
botwhatsa/
├── docker-compose.yml              # Orchestration complète (Postgres, Redis, Evolution, Backend, Frontend, Caddy)
├── caddy/Caddyfile                 # Reverse proxy HTTPS
├── apps/
│   ├── backend/                    # API Fastify + Prisma + Socket.IO + Workers
│   │   ├── prisma/
│   │   │   ├── schema.prisma               # Schéma de données + index SQL
│   │   │   └── schema.postgres.prisma      # Schéma utilisé lors du build Docker
│   │   ├── src/
│   │   │   ├── server.ts                   # Point d'entrée, bootstrap, seed admins/closers & planificateurs
│   │   │   ├── config/env.ts               # Variables d'environnement
│   │   │   ├── plugins/                    # Prisma, JWT Auth, Socket.IO
│   │   │   ├── queues/                     # Files asynchrones BullMQ
│   │   │   └── modules/
│   │   │       ├── agent/                  # Moteur IA (Gemini/OpenAI/Claude), prompts & schémas Zod
│   │   │       ├── auth/                   # Connexion JWT, gestion comptes Admins & Closers
│   │   │       ├── catalog/                # Gestion & envoi des catalogues/brochures PDF
│   │   │       ├── conversations/          # API conversations & messages temps réel
│   │   │       ├── followups/              # Relances WhatsApp automatiques anti-ban
│   │   │       ├── hubspot/                # Intégration HubSpot CRM & Pipeline 4352514296
│   │   │       ├── leads/                  # Leads, Closing, Appels, Tâches, Commissions & Reporting mensuel
│   │   │       ├── scoring/                # Calcul du score 0–100 et routage commercial
│   │   │       ├── settings/               # Config IA, Closing, Santé & Sauvegardes (backup.service.ts)
│   │   │       ├── stats/                  # KPIs Dashboard Admin & Cockpit Closer
│   │   │       └── whatsapp/               # Webhook Evolution API, anti-doublon, @lid, envoi WhatsApp
│   │   └── tests/                          # Suite de tests unitaires Vitest (62 tests)
│   └── frontend/                   # Interface React + TypeScript + TailwindCSS
│       └── src/
│           ├── components/                 # Layout, navigation cloisonnée, notifications, modal WhatsApp QR
│           ├── lib/                        # Client API Axios, AuthContext, Socket.IO
│           └── pages/
│               ├── Login.tsx               # Connexion sécurisée
│               ├── Overview.tsx            # Vue d'ensemble Admin / Cockpit Quotidien Closer
│               ├── Tasks.tsx               # To-Do List & Rappels d'appels
│               ├── Leads.tsx               # Portefeuille Prospects & Clients avec filtres offres/statuts
│               ├── LeadDetail.tsx          # Fiche Prospect : Appels, Checklist 6 étapes, Conversion Client
│               ├── Conversations.tsx       # Messagerie WhatsApp temps réel + prise de main humaine
│               ├── Reports.tsx             # Bilan Mensuel interactif + Export Excel
│               ├── FollowUps.tsx           # Gestion des relances automatiques
│               ├── Simulator.tsx           # Simulateur de test du bot IA (Admin)
│               └── Settings.tsx            # Config IA, Prompts, Catalogues PDF, Closers & Backups (Admin)
└── FONCTIONNEMENT_PROJET.md        # Ce document
```

---

## 11. Commandes utiles (Développement, Tests & Production)

### En développement local
```bash
# Lancer le backend en mode watch
npm run dev:backend

# Lancer le frontend Vite
npm run dev:frontend

# Exécuter toute la suite de tests backend (Vitest)
npm --workspace=apps/backend test

# Compiler backend + frontend
npm run build
```

### Déploiement / Mise à jour sur le VPS de production
```bash
# 1. Récupérer la dernière version depuis GitHub
git pull origin main

# 2. Reconstruire et redémarrer uniquement backend et frontend sans couper Postgres/Redis/WhatsApp
docker compose up -d --build --no-deps backend frontend

# 3. Vérifier les logs en direct du backend
docker logs -f ict-backend --tail 100
```

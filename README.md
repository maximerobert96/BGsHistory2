# BGsHistory

## What is the project?
This is a full-stack web app using React for the front-end and Express for the back-end. Programming language is NodeJS. It's a hearthstone battlegrounds card library with filters accurate to the game compared to the official card library (main differences are that you can select multiple tribes to better reflect what you see in-game, there are more filters, the filters actually remove cards that are not available, the data is reviewed). The website also offers the possibility to look at previous patches and previous versions of cards, and see the changes.

### Why is it called BGsHistory?
The original idea was to have a website where you could go to any date in the past and see the state of Hearthstone Battlegrounds at the time: what cards were in the rotation, what gimmick was active, the old versions of the cards. This was to have a comprehensive and visual history of the game mode so that people can refer to it for multiple use cases, like watching an old youtube video, making content related to that, nostalgia, etc.

### Why move away from that original vision?
The original idea was very hard to sustain alone. The data I have from the game mode kept changing format, there were a lot of bugs in the data I would need to manually fix for each patch, and I started to realize whenever I worked on the project I was spending most of the time fixing data instead of developing new features. (If you're curious, server/db/patchChanges.js is where I made most of my data changes). I took a step back and realized that my main use case of my website is to use it like the official hearthstone battlegrounds card library, but better in terms of filters. I didn't fully pivot from my original vision, I still support the history, but I focus on the most recent patches and the previous ones might have data errors or miss images.

## AI disclosure
As of December 2026, an AI agent has been added to the project. Every commit done by AI will have [AI] at the start, and every branch where an AI implements a feature will have ai/ at the start of the branch name. Otherwise everything else is written on my own.

## Features (TODO: add images to this readme)
* Access all the cards currently in the game
* Quick glance of what got changed with the most recent patch
* Rich filters
* Easy navigation between the cards in the current filter
* Custom pages for exclusive card pools like Buddies and Putricide Creations
* Link to official patch notes for reference
* Generate placeholder cards

### Features on my radar (what I'd like to implement)
* Better site navigation (currently I manually go to the routes I want)
* Apply a complex filter from a card (like if I'm looking at Faelin, I could with a single click apply a Faelin filter that filters the library in tier 2, tier 4 and tier 6 cards that respect the hero power)
* For a card that got changed by a patch, highlight the differences
* Page where I can see the full history of a card. I have a route server-side for that already, just need something client facing
* Search features
* Automatically generate placeholder cards if they're missing. I can already generate them, but it's not automatic. Or fetch card images from patch notes (if the patch notes contain these images of the cards)
* Probability calculators and simulations for stuff like Putricide Creations and Dark Gifts

## Manual data changes

The admin page at `/admin/changes` lets you search cards by name or dbfId and apply the same changes as `server/db/changeHandler.js`'s `addNewChange()`: add or update fields, remove fields, replace a card object, choose which builds are affected, and optionally update the golden version. It supports single-card and batch edits (manual selection or filter-based selection) with a preview before writing.

Staged changes go to the reserved upcoming build `999999999`. Once the real build number is known, use the "Finalize upcoming" action on the admin page to rename it. Public views for the latest real build and the upcoming build are available at `/latest/cards` and `/upcoming/cards` (and their `/patch-changes` variants).

## Future of the project
I didn't work much on this project in the last year because of my full-time job requiring more focus, and recently some better projects have already released doing most of the features I was working on (notably nomi.gg and hsbg.cards). I'll still continue as a passion project and to implement features that others haven't thought about.

## How to run the project?
in the client directory and in the server directory, do in the command line:
```shell
npm run start
```
Or npm run dev in the server directory if you want the server to refresh with changes.  

There might be no simple way for a collaborator to download the images at the moment. This is not a feature on my radar for short-term, so feel free to implement something. My images are stored in `client/public/cards/[locale]/[buildNumber]/[imagedbfId].png` and I have images for whenever a card got changed (so like if card A gets changed in patches 11, 13, I'll have cards/en_US/11/A.png and cards/en_US/13/A.png)
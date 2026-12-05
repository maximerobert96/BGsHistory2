const dbManager = require('../dbManager');


function getActiveCardsMappingJson(){
    return dbManager.getJsonFromFile("./optimization/active-cards.json");    
}

function getChangesMappingJson(){
    return dbManager.getJsonFromFile("./optimization/card-changes.json");    
}

function getPutricidePoolJson() {
    return dbManager.getJsonFromFile("./optimization/putricide_pools.json");   
}

function getBuddyPoolJson() {
    return dbManager.getJsonFromFile("./optimization/buddy_pools.json");   
}

/**
 * "latest", "upcoming" and the reserved upcoming build number need to be
 * resolved live instead of from the precomputed optimization files.
 */
function isSpecialPatchId(patchId) {
    if (patchId === undefined || patchId === null) {
        return false;
    }
    let value = patchId.toString().toLowerCase();
    return value === "latest" || value === "upcoming" || dbManager.isUpcomingPatch(patchId);
}

function getLiveActiveCardsObjOfPatch(patchId) {
    let activeCards = dbManager.getActiveCardsOfPatch(patchId);
    let activeCardsObj = {};
    for (let card of activeCards) {
        activeCardsObj[card.dbfId] = card;
    }
    return activeCardsObj;
}

function getActiveCardsObjOfPatch(patchId) {
    if (isSpecialPatchId(patchId)) {
        return getLiveActiveCardsObjOfPatch(patchId);
    }

    let activeCardsMappingJson = getActiveCardsMappingJson();
    let mappingActiveCardsOfPatch = activeCardsMappingJson[patchId] || {};
    let activeCards = {};

    for(let version in mappingActiveCardsOfPatch){
        let cards = mappingActiveCardsOfPatch[version];
        let jsonOfPatch = dbManager.getJsonDBOfPatch(version);
        for(let card of cards){
            let activeCard = jsonOfPatch[card];
            if (!activeCard) {
                continue;
            }
            activeCard.version = parseInt(version);
            activeCards[activeCard.dbfId] = activeCard;
        }
    }
    return activeCards;
}

function getActiveCardsOfPatch(patchId){
    return Object.values(getActiveCardsObjOfPatch(patchId));
}

function applyChangesToActiveCards(activeCards, changesOfPatch){
    let isRemoved;

    for(let cardId in changesOfPatch) {
        isRemoved = false;

        let cardChange = changesOfPatch[cardId];
        for(let change of cardChange) {
            if(change.hasOwnProperty("changeType") && change.changeType === "removal") {
                isRemoved = true;
            }
        }

        // adding the card to active cards if it was removed in this patch, but with a removed flag
        if(isRemoved) {
            activeCards[cardId] = dbManager.getCardById(cardId, cardChange.oldVersion);
            activeCards[cardId].removed = true;
        }

        // skip cards that don't exist for now (might be linked to hero powers, golden versions, related cards, etc.)
        if(activeCards[cardId] === undefined) {
            continue;
        }

        activeCards[cardId].changes = cardChange;
    }

    return Object.values(activeCards);
}

function getActiveCardsOfPatchWithChanges(patchId){
    let activeCards = getActiveCardsObjOfPatch(patchId);
    let changesOfPatch = getChangesOfPatch(patchId);
    return applyChangesToActiveCards(activeCards, changesOfPatch);
}

function getChangesOfPatch(patchId) {
    if (isSpecialPatchId(patchId)) {
        return getCardChangesForAPatch(patchId);
    }
    let changesMappingJson = getChangesMappingJson();
    return changesMappingJson[patchId] || {};
}

/**
 * Builds the change list for a patch from the live patch data. Used for the
 * latest/upcoming aliases and as the source for the optimized change file.
 */
function getCardChangesForAPatch(patchId){
    let changesSecondPatch = dbManager.getChangesOfPatch(patchId).cardChanges;
    let changesJson = {};
    for(let change of changesSecondPatch) {
        try {
            let cardDbfId = Object.keys(change)[0];
            let changesArray = convertToChangesArray(change);

            changesJson[cardDbfId] = changesArray;
        } catch (error) {
            console.error(error.message);
        }
    }

    return changesJson;
}

/**
 * Types of change that can automatically be determined: change, new, returning, removal
 * @param {*} change
 * @returns
 */
function convertToChangesArray(change){
    let cardDbfId = Object.keys(change)[0];
    let card = change[cardDbfId];
    let changesArray = [];
    let olderVersionExists = parseInt(card.old.version) !== parseInt(card.new.version);
    let itIsNowAnActiveMinion = (card.changes.hasOwnProperty("isBattlegroundsPoolMinion") && card.changes.isBattlegroundsPoolMinion.new !== undefined);
    let itIsNowAnActiveHero = (card.changes.hasOwnProperty("battlegroundsHero") && card.changes.battlegroundsHero.new !== undefined);
    let itIsNoLongerAnActiveMinion = (card.changes.hasOwnProperty("isBattlegroundsPoolMinion") && card.changes.isBattlegroundsPoolMinion.old !== undefined);
    let itIsNoLongerAnActiveHero = (card.changes.hasOwnProperty("battlegroundsHero") && card.changes.battlegroundsHero.old !== undefined);
    let associatedTribes = card.new.hasOwnProperty("associatedTribes") ? card.new.associatedTribes : ["GENERAL"] ;
    let isGolden = card.new.hasOwnProperty("battlegroundsNormalDbfId");
    let commonFields = {associatedTribes};
    if(isGolden) {
        commonFields = {...commonFields, battlegroundsNormalDbfId: card.new.battlegroundsNormalDbfId};
    }

    let allChangesAreNew = true;
    for(let field in card.changes){
        if(card.changes[field].old !== undefined) {
            allChangesAreNew = false;
            break;
        }
    }

    let allChangesAreOld = true;
    for(let field in card.changes){
        if(card.changes[field].new !== undefined) {
            allChangesAreOld = false;
            break;
        }
    }

    // new
    if(!olderVersionExists) {
        let changeType = "new";
        let newVersion = card.new.version;
        changesArray.push({changeType, newVersion, ...commonFields});
    }

    // returning
    if(olderVersionExists && (itIsNowAnActiveMinion || itIsNowAnActiveHero)) {
        let changeType = "returning";
        let newVersion = card.new.version;
        changesArray.push({changeType, newVersion, ...commonFields});
    }

    // removal
    if(itIsNoLongerAnActiveHero || itIsNoLongerAnActiveMinion) {
        let changeType = "removal";
        let oldVersion = card.old.version;

        changesArray.push({changeType, oldVersion, ...commonFields});
    }

    // change
    if((olderVersionExists && !allChangesAreNew && !allChangesAreOld) || changesArray.length === 0){
        let changeType = "change";
        let changes = card.changes;
        let oldVersion = card.old.version;
        let newVersion = card.new.version;
        changesArray.push({changeType, changes, oldVersion, newVersion, ...commonFields});
    }

    return changesArray;
}

function getPutricideCards(patchId) {
    let putriPoolJson = getPutricidePoolJson();

    let mostRecentPools;

    for(let patchObj of putriPoolJson) {
        let currentPatchId = Object.keys(patchObj)[0];
        if(parseInt(patchId) >= parseInt(currentPatchId)) {
            mostRecentPools = patchObj;
        } else {
            break;
        }
    }
    let recentPool1 = Object.values(mostRecentPools)[0].pool1;
    let recentPool2 = Object.values(mostRecentPools)[0].pool2;

    let putricideCards = [];

    for(let cardId of recentPool1) {
        let currentCard = dbManager.getCardById(cardId);
        currentCard.undeadCreationPool = 1;
        putricideCards.push(currentCard);
    }
    for(let cardId of recentPool2) {
        let currentCard = dbManager.getCardById(cardId);
        currentCard.undeadCreationPool = 2;
        putricideCards.push(currentCard);
    }

    return putricideCards;
}

function getBuddies(patchId) {
    let buddyPoolJson = getBuddyPoolJson();

    let mostRecentPatch;

    for(let patchObj of buddyPoolJson) {
        let currentPatchId = Object.keys(patchObj)[0];
        if(parseInt(patchId) >= parseInt(currentPatchId)) {
            mostRecentPatch = patchObj;
        } else {
            break;
        }
    }
    let buddiesOfRecentPatch = Object.values(mostRecentPatch)[0];

    let buddies = [];

    buddiesOfRecentPatch.forEach((buddyDbfId) => {
        buddies.push(dbManager.getCardById(buddyDbfId, mostRecentPatch));
    });

    return buddies;
}



module.exports = {
    isSpecialPatchId, getActiveCardsOfPatch, getActiveCardsOfPatchWithChanges, getChangesOfPatch, getCardChangesForAPatch, convertToChangesArray, getPutricideCards, getBuddies
}

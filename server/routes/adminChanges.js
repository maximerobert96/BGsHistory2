const express = require("express");
const adminChanges = require("../db/adminChanges");

const adminChangeRoutes = express.Router();

function sendError(res, error, status) {
    res.status(status || 400);
    res.json({error: error.message});
}

adminChangeRoutes.route("/admin/changes/builds").get(function(req, res) {
    try {
        res.json(adminChanges.listBuilds());
    } catch (error) {
        sendError(res, error, 500);
    }
});

adminChangeRoutes.route("/admin/changes/cards").get(function(req, res) {
    try {
        let result = adminChanges.searchCards({
            build: req.query.build,
            filters: req.query,
            limit: req.query.limit,
            offset: req.query.offset
        });
        res.json(result);
    } catch (error) {
        sendError(res, error);
    }
});

adminChangeRoutes.route("/admin/changes/cards/:dbfId").get(function(req, res) {
    try {
        let result = adminChanges.getCardDetails(
            req.params.dbfId,
            req.query.build || "latest"
        );
        res.json(result);
    } catch (error) {
        sendError(res, error);
    }
});

adminChangeRoutes.route("/admin/changes/select").post(function(req, res) {
    try {
        res.json(adminChanges.selectCardIds({
            build: req.body.build,
            filters: req.body.filters || {}
        }));
    } catch (error) {
        sendError(res, error);
    }
});

adminChangeRoutes.route("/admin/changes/preview").post(function(req, res) {
    try {
        res.json(adminChanges.previewChanges(req.body));
    } catch (error) {
        sendError(res, error);
    }
});

adminChangeRoutes.route("/admin/changes/apply").post(function(req, res) {
    try {
        res.json(adminChanges.applyChanges(req.body));
    } catch (error) {
        sendError(res, error);
    }
});

adminChangeRoutes.route("/admin/changes/finalize").post(function(req, res) {
    try {
        res.json(adminChanges.finalizeUpcoming(req.body));
    } catch (error) {
        sendError(res, error);
    }
});

adminChangeRoutes.route("/admin/changes/refresh-optimized").post(function(req, res) {
    try {
        res.json(adminChanges.refreshOptimized(req.body));
    } catch (error) {
        sendError(res, error);
    }
});

module.exports = adminChangeRoutes;

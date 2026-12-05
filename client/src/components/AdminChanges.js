import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import Alert from "react-bootstrap/Alert";
import Badge from "react-bootstrap/Badge";
import Button from "react-bootstrap/Button";
import Col from "react-bootstrap/Col";
import Container from "react-bootstrap/Container";
import Form from "react-bootstrap/Form";
import Modal from "react-bootstrap/Modal";
import Row from "react-bootstrap/Row";
import Spinner from "react-bootstrap/Spinner";
import Table from "react-bootstrap/Table";
import "./adminChanges.css";

const API = "http://localhost:5000";
const UPCOMING_BUILD = 999999999;
const PAGE_SIZE = 50;
const AFFECTED_BUILD_OPTIONS = [
    {value: "ALL_FROM_NOW", label: "This build and every later version"},
    {value: "ONLY_THIS", label: "Only this build"},
    {value: "RANGE", label: "A range of builds"},
    {value: "FIRST", label: "The first version of the card (build is ignored)"},
    {value: "RECENT", label: "The most recent version of the card (build is ignored)"}
];
const TYPE_OPTIONS = [
    "", "MINION", "HERO", "HERO_POWER", "SPELL", "BATTLEGROUND_SPELL",
    "BATTLEGROUND_TRINKET", "BATTLEGROUND_ANOMALY",
    "BATTLEGROUND_QUEST_REWARD", "BATTLEGROUND_HERO_BUDDY"
];
const TRIBE_OPTIONS = [
    "", "GENERAL", "BEAST", "DEMON", "DRAGON", "ELEMENTAL", "MECHANICAL",
    "MURLOC", "NAGA", "PIRATE", "QUILBOAR", "UNDEAD"
];
const FIELD_TYPE_OPTIONS = ["string", "number", "boolean", "null", "array", "object"];

const EMPTY_FILTERS = {
    q: "",
    type: "",
    tribe: "",
    techLevel: "",
    active: "",
    hasField: "",
    field: "",
    value: ""
};

async function api(path, options = {}) {
    let response = await fetch(`${API}${path}`, {
        ...options,
        headers: {
            "Content-Type": "application/json",
            ...(options.headers || {})
        }
    });
    let body;
    try {
        body = await response.json();
    } catch (error) {
        body = null;
    }
    if (!response.ok) {
        throw new Error((body && body.error) || response.statusText);
    }
    return body;
}

function emptyFieldRow() {
    return {key: "", type: "string", value: ""};
}

function parseFieldValue(row) {
    switch (row.type) {
        case "string":
            return row.value;
        case "number": {
            let number = Number(row.value);
            if (row.value === "" || Number.isNaN(number)) {
                throw new Error(`Field ${row.key} must be a number.`);
            }
            return number;
        }
        case "boolean":
            return row.value === "true";
        case "null":
            return null;
        case "array":
        case "object": {
            try {
                return JSON.parse(row.value);
            } catch (error) {
                throw new Error(`Field ${row.key} must contain valid JSON.`);
            }
        }
        default:
            return row.value;
    }
}

function buildNewFields(rows) {
    let newFields = {};
    for (let row of rows) {
        let key = row.key.trim();
        if (key === "") {
            continue;
        }
        newFields[key] = parseFieldValue(row);
    }
    return newFields;
}

function buildQuery(filters, page) {
    let params = new URLSearchParams();
    for (let key of Object.keys(filters)) {
        if (filters[key] !== "" && filters[key] !== undefined && filters[key] !== null) {
            params.set(key, filters[key]);
        }
    }
    params.set("limit", PAGE_SIZE.toString());
    params.set("offset", (page * PAGE_SIZE).toString());
    return params.toString();
}

function publicCardsLink(build) {
    if (parseInt(build) === UPCOMING_BUILD) {
        return "/upcoming/cards";
    }
    return `/${build}/cards`;
}

export default function AdminChanges() {
    let [builds, setBuilds] = useState([]);
    let [selectedBuild, setSelectedBuild] = useState(null);
    let [filters, setFilters] = useState({...EMPTY_FILTERS});
    let [page, setPage] = useState(0);
    let [searchResult, setSearchResult] = useState({total: 0, items: []});
    let [searching, setSearching] = useState(false);
    let [selectedCards, setSelectedCards] = useState([]);
    let [detail, setDetail] = useState(null);
    let [searchNonce, setSearchNonce] = useState(0);

    let [newFieldsRows, setNewFieldsRows] = useState([emptyFieldRow()]);
    let [removedRows, setRemovedRows] = useState([{field: ""}]);
    let [areReplacing, setAreReplacing] = useState(false);
    let [replaceJson, setReplaceJson] = useState("");
    let [affectedBuilds, setAffectedBuilds] = useState("ALL_FROM_NOW");
    let [build2, setBuild2] = useState("");
    let [modifyGolden, setModifyGolden] = useState(false);
    let [goldenId, setGoldenId] = useState("");
    let [goldenText, setGoldenText] = useState("");

    let [preview, setPreview] = useState(null);
    let [previewPayload, setPreviewPayload] = useState(null);
    let [showPreview, setShowPreview] = useState(false);
    let [applyResult, setApplyResult] = useState(null);
    let [refreshResult, setRefreshResult] = useState(null);
    let [finalizeBuild, setFinalizeBuild] = useState("");
    let [finalizeResult, setFinalizeResult] = useState(null);

    let [busy, setBusy] = useState(false);
    let [error, setError] = useState("");
    let [notice, setNotice] = useState("");

    useEffect(() => {
        async function loadBuilds() {
            try {
                let loadedBuilds = await api("/admin/changes/builds");
                setBuilds(loadedBuilds);
                if (loadedBuilds.length > 0) {
                    setSelectedBuild(loadedBuilds[0].value);
                }
            } catch (loadError) {
                setError(loadError.message);
            }
        }
        loadBuilds();
    }, []);

    useEffect(() => {
        if (selectedBuild === null) {
            return;
        }
        let cancelled = false;
        let timeout = setTimeout(async () => {
            setSearching(true);
            try {
                let query = buildQuery(filters, page);
                let result = await api(`/admin/changes/cards?build=${selectedBuild}&${query}`);
                if (!cancelled) {
                    setSearchResult(result);
                }
            } catch (searchError) {
                if (!cancelled) {
                    setError(searchError.message);
                }
            } finally {
                if (!cancelled) {
                    setSearching(false);
                }
            }
        }, 300);

        return () => {
            cancelled = true;
            clearTimeout(timeout);
        };
    }, [selectedBuild, filters, page, searchNonce]);

    useEffect(() => {
        if (selectedCards.length !== 1 || selectedBuild === null) {
            setDetail(null);
            return;
        }
        let cancelled = false;
        async function loadDetail() {
            try {
                let cardDetail = await api(`/admin/changes/cards/${selectedCards[0].dbfId}?build=${selectedBuild}`);
                if (!cancelled) {
                    setDetail(cardDetail);
                }
            } catch (detailError) {
                if (!cancelled) {
                    setDetail({error: detailError.message});
                }
            }
        }
        loadDetail();
        return () => {
            cancelled = true;
        };
    }, [selectedCards, selectedBuild]);

    let buildOptions = useMemo(() => {
        return builds;
    }, [builds]);

    function onBuildChange(value) {
        setSelectedBuild(parseInt(value));
        setSelectedCards([]);
        setDetail(null);
        setPage(0);
    }

    function updateFilter(key, value) {
        setFilters((current) => ({...current, [key]: value}));
        setPage(0);
    }

    function clearFilters() {
        setFilters({...EMPTY_FILTERS});
        setPage(0);
    }

    function isSelected(dbfId) {
        return selectedCards.some((card) => card.dbfId === dbfId);
    }

    function toggleSelected(item) {
        setSelectedCards((current) => {
            if (current.some((card) => card.dbfId === item.dbfId)) {
                return current.filter((card) => card.dbfId !== item.dbfId);
            }
            return [...current, {dbfId: item.dbfId, name: item.name}];
        });
    }

    async function selectAllMatching() {
        setBusy(true);
        setError("");
        try {
            let result = await api("/admin/changes/select", {
                method: "POST",
                body: JSON.stringify({build: selectedBuild, filters: filters})
            });
            let knownNames = new Map();
            for (let card of selectedCards) {
                knownNames.set(card.dbfId, card.name);
            }
            for (let item of searchResult.items) {
                knownNames.set(item.dbfId, item.name);
            }
            setSelectedCards(result.cardIds.map((dbfId) => ({
                dbfId: dbfId,
                name: knownNames.get(dbfId) || ""
            })));
            setNotice(`Selected ${result.total} matching cards.`);
        } catch (selectError) {
            setError(selectError.message);
        } finally {
            setBusy(false);
        }
    }

    function updateFieldRow(index, key, value) {
        setNewFieldsRows((rows) => rows.map((row, rowIndex) => {
            if (rowIndex !== index) {
                return row;
            }
            let updated = {...row, [key]: value};
            if (key === "type" && value === "boolean" && updated.value !== "true" && updated.value !== "false") {
                updated.value = "true";
            }
            return updated;
        }));
    }

    function addFieldRow() {
        setNewFieldsRows((rows) => [...rows, emptyFieldRow()]);
    }

    function removeFieldRow(index) {
        setNewFieldsRows((rows) => rows.filter((row, rowIndex) => rowIndex !== index));
    }

    function updateRemovedRow(index, value) {
        setRemovedRows((rows) => rows.map((row, rowIndex) => {
            return rowIndex === index ? {field: value} : row;
        }));
    }

    function addRemovedRow() {
        setRemovedRows((rows) => [...rows, {field: ""}]);
    }

    function removeRemovedRow(index) {
        setRemovedRows((rows) => rows.filter((row, rowIndex) => rowIndex !== index));
    }

    function toggleReplaceMode(checked) {
        setAreReplacing(checked);
        if (checked && replaceJson.trim() === "") {
            if (detail && detail.found) {
                setReplaceJson(JSON.stringify(detail.card, null, 2));
            } else if (selectedCards.length === 1) {
                setReplaceJson(JSON.stringify({dbfId: selectedCards[0].dbfId}, null, 2));
            }
        }
    }

    function useCurrentCardAsReplacement() {
        if (detail && detail.found) {
            setReplaceJson(JSON.stringify(detail.card, null, 2));
        } else if (selectedCards.length === 1) {
            setReplaceJson(JSON.stringify({dbfId: selectedCards[0].dbfId}, null, 2));
        }
    }

    function buildPayload() {
        if (!selectedBuild) {
            throw new Error("Choose a build first.");
        }
        if (selectedCards.length === 0) {
            throw new Error("Select at least one card.");
        }

        let newFields;
        if (areReplacing) {
            try {
                newFields = JSON.parse(replaceJson);
            } catch (jsonError) {
                throw new Error("The replacement card must be valid JSON.");
            }
            if (!newFields || Array.isArray(newFields) || typeof newFields !== "object") {
                throw new Error("The replacement card must be a JSON object.");
            }
        } else {
            newFields = buildNewFields(newFieldsRows);
        }

        let removedFields = areReplacing
            ? []
            : removedRows.map((row) => row.field.trim()).filter((field) => field !== "");

        let hasNewFields = Object.keys(newFields).length > 0;
        if (!areReplacing && !hasNewFields && removedFields.length === 0 && !modifyGolden) {
            throw new Error("Nothing to change: add a field, remove a field, or modify the golden version.");
        }

        let payload = {
            build: selectedBuild,
            cardIds: selectedCards.map((card) => card.dbfId),
            newFields: newFields,
            removedFields: removedFields,
            areReplacing: areReplacing,
            affectedBuilds: affectedBuilds,
            build2: affectedBuilds === "RANGE" ? build2 : undefined,
            modifyGolden: modifyGolden,
            goldenText: modifyGolden && goldenText !== "" ? goldenText : undefined,
            goldenId: modifyGolden && goldenId !== "" ? goldenId : undefined
        };
        if (affectedBuilds === "RANGE" && build2 === "") {
            throw new Error("Choose the end build for the range.");
        }
        return payload;
    }

    async function handlePreview() {
        setError("");
        setNotice("");
        setApplyResult(null);
        setRefreshResult(null);
        setBusy(true);
        try {
            let payload = buildPayload();
            let previewResult = await api("/admin/changes/preview", {
                method: "POST",
                body: JSON.stringify(payload)
            });
            setPreview(previewResult);
            setPreviewPayload(payload);
            setShowPreview(true);
        } catch (previewError) {
            setError(previewError.message);
        } finally {
            setBusy(false);
        }
    }

    async function handleApply() {
        if (!previewPayload) {
            return;
        }
        setBusy(true);
        setError("");
        try {
            let result = await api("/admin/changes/apply", {
                method: "POST",
                body: JSON.stringify(previewPayload)
            });
            setApplyResult(result);
            setShowPreview(false);
            setPreview(null);
            setPreviewPayload(null);
            setSearchNonce((value) => value + 1);
            setNotice(`Applied changes to ${result.results.length} card(s).`);
        } catch (applyError) {
            setError(applyError.message);
        } finally {
            setBusy(false);
        }
    }

    async function refreshOptimizedViews() {
        if (!applyResult || !applyResult.effectiveBuilds) {
            return;
        }
        let buildsToRefresh = applyResult.effectiveBuilds.filter((build) => parseInt(build) !== UPCOMING_BUILD);
        if (buildsToRefresh.length === 0) {
            return;
        }
        setBusy(true);
        setError("");
        try {
            let result = await api("/admin/changes/refresh-optimized", {
                method: "POST",
                body: JSON.stringify({builds: buildsToRefresh})
            });
            setRefreshResult(result);
        } catch (refreshError) {
            setError(refreshError.message);
        } finally {
            setBusy(false);
        }
    }

    async function handleFinalize() {
        let message = `Finalize upcoming changes as build ${finalizeBuild}? This renames the reserved upcoming build in mapping.json, patches.json and the patch files.`;
        if (!window.confirm(message)) {
            return;
        }
        setBusy(true);
        setError("");
        setFinalizeResult(null);
        try {
            let result = await api("/admin/changes/finalize", {
                method: "POST",
                body: JSON.stringify({build: finalizeBuild})
            });
            setFinalizeResult(result);
            let loadedBuilds = await api("/admin/changes/builds");
            setBuilds(loadedBuilds);
            setSelectedBuild(result.build);
            setSelectedCards([]);
        } catch (finalizeError) {
            setError(finalizeError.message);
        } finally {
            setBusy(false);
        }
    }

    let selectedPreview = selectedCards.slice(0, 100);
    let extraSelectedCount = selectedCards.length - selectedPreview.length;
    let numericQuery = /^\d+$/.test(filters.q.trim()) ? parseInt(filters.q.trim()) : null;
    let hasExactMatch = numericQuery !== null && (
        searchResult.items.some((item) => item.dbfId === numericQuery) ||
        selectedCards.some((card) => card.dbfId === numericQuery)
    );

    function addNewCardId() {
        if (numericQuery === null || hasExactMatch) {
            return;
        }
        setSelectedCards((current) => [...current, {dbfId: numericQuery, name: ""}]);
    }

    return (
        <Container fluid className="admin-changes">
            <Row className="admin-header">
                <Col>
                    <h1>Manual card changes</h1>
                    <p className="text-muted">
                        Create and apply changes through the same data path as <code>addNewChange()</code>.
                    </p>
                </Col>
                <Col md="auto">
                    <Link to={publicCardsLink(selectedBuild || UPCOMING_BUILD)}>View public card list</Link>
                </Col>
            </Row>

            {error && <Alert variant="danger" dismissible onClose={() => setError("")}>{error}</Alert>}
            {notice && <Alert variant="success" dismissible onClose={() => setNotice("")}>{notice}</Alert>}

            <Row>
                <Col lg={7}>
                    <div className="admin-panel">
                        <Row className="align-items-end">
                            <Col md={5}>
                                <Form.Group>
                                    <Form.Label>Build</Form.Label>
                                    <Form.Select
                                        value={selectedBuild || ""}
                                        onChange={(event) => onBuildChange(event.target.value)}
                                    >
                                        {buildOptions.map((build) => (
                                            <option key={build.value} value={build.value}>
                                                {build.label}
                                            </option>
                                        ))}
                                    </Form.Select>
                                </Form.Group>
                            </Col>
                            <Col md={7}>
                                <Form.Group>
                                    <Form.Label>Search by name or dbfId</Form.Label>
                                    <Form.Control
                                        type="text"
                                        value={filters.q}
                                        placeholder="e.g. Kangor or 59935"
                                        onChange={(event) => updateFilter("q", event.target.value)}
                                    />
                                </Form.Group>
                            </Col>
                        </Row>

                        <Row className="mt-2">
                            <Col md={4}>
                                <Form.Group>
                                    <Form.Label>Type</Form.Label>
                                    <Form.Select value={filters.type} onChange={(event) => updateFilter("type", event.target.value)}>
                                        {TYPE_OPTIONS.map((type) => <option key={type} value={type}>{type || "Any type"}</option>)}
                                    </Form.Select>
                                </Form.Group>
                            </Col>
                            <Col md={4}>
                                <Form.Group>
                                    <Form.Label>Tribe</Form.Label>
                                    <Form.Select value={filters.tribe} onChange={(event) => updateFilter("tribe", event.target.value)}>
                                        {TRIBE_OPTIONS.map((tribe) => <option key={tribe} value={tribe}>{tribe || "Any tribe"}</option>)}
                                    </Form.Select>
                                </Form.Group>
                            </Col>
                            <Col md={4}>
                                <Form.Group>
                                    <Form.Label>Tavern tier</Form.Label>
                                    <Form.Select value={filters.techLevel} onChange={(event) => updateFilter("techLevel", event.target.value)}>
                                        <option value="">Any tier</option>
                                        {[1, 2, 3, 4, 5, 6, 7].map((tier) => <option key={tier} value={tier}>{tier}</option>)}
                                    </Form.Select>
                                </Form.Group>
                            </Col>
                        </Row>

                        <Row className="mt-2">
                            <Col md={4}>
                                <Form.Group>
                                    <Form.Label>Active as</Form.Label>
                                    <Form.Select value={filters.active} onChange={(event) => updateFilter("active", event.target.value)}>
                                        <option value="">Any</option>
                                        <option value="hero">Hero</option>
                                        <option value="minion">Minion</option>
                                        <option value="spell">Tavern spell</option>
                                        <option value="trinket">Trinket</option>
                                    </Form.Select>
                                </Form.Group>
                            </Col>
                            <Col md={4}>
                                <Form.Group>
                                    <Form.Label>Has field</Form.Label>
                                    <Form.Control
                                        type="text"
                                        value={filters.hasField}
                                        placeholder="e.g. battlegroundsPremiumDbfId"
                                        onChange={(event) => updateFilter("hasField", event.target.value)}
                                    />
                                </Form.Group>
                            </Col>
                            <Col md={2}>
                                <Form.Group>
                                    <Form.Label>Field</Form.Label>
                                    <Form.Control
                                        type="text"
                                        value={filters.field}
                                        placeholder="techLevel"
                                        onChange={(event) => updateFilter("field", event.target.value)}
                                    />
                                </Form.Group>
                            </Col>
                            <Col md={2}>
                                <Form.Group>
                                    <Form.Label>Equals</Form.Label>
                                    <Form.Control
                                        type="text"
                                        value={filters.value}
                                        placeholder="4"
                                        onChange={(event) => updateFilter("value", event.target.value)}
                                    />
                                </Form.Group>
                            </Col>
                        </Row>

                        <div className="mt-3">
                            <Button variant="outline-secondary" size="sm" onClick={clearFilters}>Clear filters</Button>
                            <Button
                                variant="outline-primary"
                                size="sm"
                                className="ms-2"
                                onClick={selectAllMatching}
                                disabled={busy || searchResult.total === 0}
                            >
                                Select all {searchResult.total} matching
                            </Button>
                        </div>

                        <div className="admin-results mt-3">
                            {searching && <p><Spinner animation="border" size="sm" /> Searching…</p>}
                            {!searching && searchResult.items.length === 0 && <p>No cards found.</p>}
                            {searchResult.items.length > 0 && (
                                <Table size="sm" bordered hover>
                                    <thead>
                                        <tr>
                                            <th></th>
                                            <th>dbfId</th>
                                            <th>Name</th>
                                            <th>Type</th>
                                            <th>Tier</th>
                                            <th>Tribes</th>
                                            <th>Version</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {searchResult.items.map((item) => (
                                            <tr key={item.dbfId} className={isSelected(item.dbfId) ? "table-active" : ""}>
                                                <td>
                                                    <Form.Check
                                                        checked={isSelected(item.dbfId)}
                                                        onChange={() => toggleSelected(item)}
                                                    />
                                                </td>
                                                <td>{item.dbfId}</td>
                                                <td>{item.name}</td>
                                                <td>{item.type}</td>
                                                <td>{item.techLevel}</td>
                                                <td>{(item.associatedTribes || []).join(", ")}</td>
                                                <td>
                                                    {item.version}
                                                    {parseInt(item.version) === UPCOMING_BUILD && (
                                                        <Badge bg="warning" text="dark" className="ms-1">upcoming</Badge>
                                                    )}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </Table>
                            )}
                        </div>

                        {numericQuery !== null && !hasExactMatch && (
                            <div className="mt-2">
                                <Button variant="outline-primary" size="sm" onClick={addNewCardId}>
                                    Use dbfId {numericQuery} as a new card
                                </Button>
                            </div>
                        )}

                        <div className="d-flex align-items-center gap-2">
                            <Button
                                variant="outline-secondary"
                                size="sm"
                                disabled={page === 0 || searching}
                                onClick={() => setPage((current) => Math.max(current - 1, 0))}
                            >
                                Previous
                            </Button>
                            <span>Showing {searchResult.items.length} of {searchResult.total}</span>
                            <Button
                                variant="outline-secondary"
                                size="sm"
                                disabled={(page + 1) * PAGE_SIZE >= searchResult.total || searching}
                                onClick={() => setPage((current) => current + 1)}
                            >
                                Next
                            </Button>
                        </div>

                        <div className="selected-cards mt-3">
                            <h5>Selected cards ({selectedCards.length})</h5>
                            {selectedCards.length === 0 && <p className="text-muted">No cards selected.</p>}
                            <div>
                                {selectedPreview.map((card) => (
                                    <Badge key={card.dbfId} bg="secondary" className="selected-card">
                                        {card.dbfId}{card.name ? ` — ${card.name}` : ""}
                                        <button
                                            type="button"
                                            className="selected-card-remove"
                                            onClick={() => toggleSelected(card)}
                                        >
                                            ×
                                        </button>
                                    </Badge>
                                ))}
                                {extraSelectedCount > 0 && <Badge bg="secondary">+{extraSelectedCount} more</Badge>}
                            </div>
                            {selectedCards.length > 0 && (
                                <Button variant="outline-danger" size="sm" className="mt-2" onClick={() => setSelectedCards([])}>
                                    Clear selection
                                </Button>
                            )}
                        </div>
                    </div>
                </Col>

                <Col lg={5}>
                    <div className="admin-panel">
                        <h4>Change</h4>

                        <Form.Group className="mb-2">
                            <Form.Label>Affected builds</Form.Label>
                            <Form.Select value={affectedBuilds} onChange={(event) => setAffectedBuilds(event.target.value)}>
                                {AFFECTED_BUILD_OPTIONS.map((option) => (
                                    <option key={option.value} value={option.value}>{option.label}</option>
                                ))}
                            </Form.Select>
                        </Form.Group>

                        {affectedBuilds === "RANGE" && (
                            <Form.Group className="mb-2">
                                <Form.Label>Range end build (not included)</Form.Label>
                                <Form.Select value={build2} onChange={(event) => setBuild2(event.target.value)}>
                                    <option value="">Choose a build</option>
                                    {builds.map((build) => (
                                        <option key={build.value} value={build.value}>{build.label}</option>
                                    ))}
                                </Form.Select>
                            </Form.Group>
                        )}

                        <Form.Check
                            className="mb-2"
                            type="checkbox"
                            id="replace-card"
                            label="Replace the whole card object (single card only)"
                            checked={areReplacing}
                            disabled={selectedCards.length > 1}
                            onChange={(event) => toggleReplaceMode(event.target.checked)}
                        />

                        {areReplacing ? (
                            <Form.Group className="mb-2">
                                <div className="d-flex justify-content-between align-items-center">
                                    <Form.Label>Replacement card JSON</Form.Label>
                                    <Button variant="outline-secondary" size="sm" onClick={useCurrentCardAsReplacement}>
                                        Use current card
                                    </Button>
                                </div>
                                <Form.Control
                                    as="textarea"
                                    rows={12}
                                    className="code-textarea"
                                    value={replaceJson}
                                    onChange={(event) => setReplaceJson(event.target.value)}
                                />
                            </Form.Group>
                        ) : (
                            <>
                                <h6>Fields to add or update</h6>
                                {newFieldsRows.map((row, index) => (
                                    <Row key={index} className="field-row g-1 mb-1">
                                        <Col md={4}>
                                            <Form.Control
                                                size="sm"
                                                placeholder="field"
                                                value={row.key}
                                                list="known-card-fields"
                                                onChange={(event) => updateFieldRow(index, "key", event.target.value)}
                                            />
                                        </Col>
                                        <Col md={3}>
                                            <Form.Select
                                                size="sm"
                                                value={row.type}
                                                onChange={(event) => updateFieldRow(index, "type", event.target.value)}
                                            >
                                                {FIELD_TYPE_OPTIONS.map((type) => (
                                                    <option key={type} value={type}>{type}</option>
                                                ))}
                                            </Form.Select>
                                        </Col>
                                        <Col md={4}>
                                            {row.type === "boolean" ? (
                                                <Form.Select
                                                    size="sm"
                                                    value={row.value}
                                                    onChange={(event) => updateFieldRow(index, "value", event.target.value)}
                                                >
                                                    <option value="true">true</option>
                                                    <option value="false">false</option>
                                                </Form.Select>
                                            ) : row.type === "null" ? (
                                                <Form.Control size="sm" value="null" disabled />
                                            ) : (
                                                <Form.Control
                                                    size="sm"
                                                    placeholder={row.type === "array" || row.type === "object" ? "JSON" : "value"}
                                                    value={row.value}
                                                    onChange={(event) => updateFieldRow(index, "value", event.target.value)}
                                                />
                                            )}
                                        </Col>
                                        <Col md={1}>
                                            <Button variant="outline-danger" size="sm" onClick={() => removeFieldRow(index)}>×</Button>
                                        </Col>
                                    </Row>
                                ))}
                                <Button variant="outline-secondary" size="sm" onClick={addFieldRow}>Add field</Button>

                                <h6 className="mt-3">Fields to remove</h6>
                                {removedRows.map((row, index) => (
                                    <Row key={index} className="field-row g-1 mb-1">
                                        <Col md={10}>
                                            <Form.Control
                                                size="sm"
                                                placeholder="field name"
                                                value={row.field}
                                                onChange={(event) => updateRemovedRow(index, event.target.value)}
                                            />
                                        </Col>
                                        <Col md={2}>
                                            <Button variant="outline-danger" size="sm" onClick={() => removeRemovedRow(index)}>×</Button>
                                        </Col>
                                    </Row>
                                ))}
                                <Button variant="outline-secondary" size="sm" onClick={addRemovedRow}>Add removed field</Button>
                            </>
                        )}

                        <Form.Check
                            className="mt-3"
                            type="checkbox"
                            id="modify-golden"
                            label="Also modify the golden version"
                            checked={modifyGolden}
                            onChange={(event) => setModifyGolden(event.target.checked)}
                        />
                        {modifyGolden && (
                            <div className="mt-2">
                                <Form.Group className="mb-2">
                                    <Form.Label>Golden id (optional)</Form.Label>
                                    <Form.Control
                                        type="number"
                                        value={goldenId}
                                        placeholder="auto-detected from battlegroundsPremiumDbfId"
                                        onChange={(event) => setGoldenId(event.target.value)}
                                    />
                                </Form.Group>
                                <Form.Group>
                                    <Form.Label>Golden text (optional)</Form.Label>
                                    <Form.Control
                                        as="textarea"
                                        rows={3}
                                        value={goldenText}
                                        onChange={(event) => setGoldenText(event.target.value)}
                                    />
                                </Form.Group>
                            </div>
                        )}

                        <Button className="mt-3 w-100" variant="primary" onClick={handlePreview} disabled={busy || selectedCards.length === 0}>
                            Preview change
                        </Button>
                    </div>

                    {detail && (
                        <div className="admin-panel mt-3">
                            <h5>Current card</h5>
                            {detail.error && <Alert variant="danger">{detail.error}</Alert>}
                            {detail.found === false && (
                                <p>dbfId {detail.dbfId} is not in the database yet. Use replace mode to create it.</p>
                            )}
                            {detail.found && (
                                <>
                                    <p>
                                        {detail.name} · version {detail.version}
                                        {detail.imageVersion !== undefined && ` · image ${detail.imageVersion}`}
                                    </p>
                                    <pre className="card-json">{JSON.stringify(detail.card, null, 2)}</pre>
                                </>
                            )}
                        </div>
                    )}
                </Col>
            </Row>

            <datalist id="known-card-fields">
                {[
                    "associatedTribes", "isBattlegroundsPoolMinion", "battlegroundsHero",
                    "techLevel", "attack", "health", "text", "pools", "relatedCards",
                    "heroPowerDbfId", "battlegroundsPremiumDbfId", "battlegroundsNormalDbfId",
                    "isBattlegroundsPoolSpell", "isBattlegroundsTrinket", "isDuoCard",
                    "bannedFromFoaF", "heroDbfId", "mechanics"
                ].map((field) => <option key={field} value={field} />)}
            </datalist>

            {applyResult && (
                <div className="admin-panel mt-3">
                    <h4>Last apply</h4>
                    <Table size="sm" bordered>
                        <thead>
                            <tr>
                                <th>Card</th>
                                <th>Build</th>
                                <th>Affected patches</th>
                                <th>Errors</th>
                            </tr>
                        </thead>
                        <tbody>
                            {applyResult.results.map((result) => (
                                <tr key={result.cardId}>
                                    <td>{result.cardId}</td>
                                    <td>{result.build}</td>
                                    <td>{result.affectedPatches.join(", ")}</td>
                                    <td>{result.errors.length > 0 ? result.errors.map((item) => item.message).join("; ") : "—"}</td>
                                </tr>
                            ))}
                        </tbody>
                    </Table>
                    {applyResult.effectiveBuilds && applyResult.effectiveBuilds.some((build) => parseInt(build) !== UPCOMING_BUILD) && (
                        <Button variant="outline-secondary" size="sm" onClick={refreshOptimizedViews} disabled={busy}>
                            Refresh optimized public views for {applyResult.effectiveBuilds.filter((build) => parseInt(build) !== UPCOMING_BUILD).join(", ")}
                        </Button>
                    )}
                    {refreshResult && (
                        <pre className="card-json mt-2">{JSON.stringify(refreshResult, null, 2)}</pre>
                    )}
                </div>
            )}

            <div className="admin-panel mt-3">
                <h4>Finalize upcoming</h4>
                <p className="text-muted">
                    Rename the reserved upcoming build ({UPCOMING_BUILD}) to a real build number. Do this once the real build is known.
                </p>
                <Row className="align-items-end">
                    <Col md={4}>
                        <Form.Group>
                            <Form.Label>Target build</Form.Label>
                            <Form.Control
                                type="number"
                                value={finalizeBuild}
                                placeholder="e.g. 260000"
                                onChange={(event) => setFinalizeBuild(event.target.value)}
                            />
                        </Form.Group>
                    </Col>
                    <Col md="auto">
                        <Button variant="warning" onClick={handleFinalize} disabled={busy || finalizeBuild === ""}>
                            Finalize upcoming
                        </Button>
                    </Col>
                </Row>
                {finalizeResult && (
                    <Alert variant="success" className="mt-2">
                        Finalized as build {finalizeResult.build}; {finalizeResult.cardsUpdated} card version(s) moved.
                        {finalizeResult.warnings.length > 0 && (
                            <ul className="mb-0 mt-2">
                                {finalizeResult.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
                            </ul>
                        )}
                    </Alert>
                )}
            </div>

            <Modal show={showPreview} onHide={() => setShowPreview(false)} size="lg">
                <Modal.Header closeButton>
                    <Modal.Title>Preview change</Modal.Title>
                </Modal.Header>
                <Modal.Body>
                    {preview && (
                        <>
                            <p>
                                {preview.summary.affectedCards} card(s), {preview.summary.affectedPatches} patch(es).
                                {preview.summary.errors > 0 && ` ${preview.summary.errors} error(s).`}
                            </p>
                            <Table size="sm" bordered>
                                <thead>
                                    <tr>
                                        <th>Card</th>
                                        <th>Name</th>
                                        <th>Effective build</th>
                                        <th>Patch ids</th>
                                        <th>Golden id</th>
                                        <th>Status</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {preview.cards.map((card) => (
                                        <tr key={card.cardId}>
                                            <td>{card.cardId}</td>
                                            <td>{card.name || "—"}</td>
                                            <td>{card.effectiveBuild || "—"}</td>
                                            <td>{card.patches ? card.patches.join(", ") : "—"}</td>
                                            <td>{card.goldenId || "—"}</td>
                                            <td>{card.error ? <span className="text-danger">{card.error}</span> : "OK"}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </Table>
                            {preview.summary.errors > 0 && (
                                <Alert variant="danger">Fix the errors above before applying.</Alert>
                            )}
                        </>
                    )}
                </Modal.Body>
                <Modal.Footer>
                    <Button variant="secondary" onClick={() => setShowPreview(false)}>Cancel</Button>
                    <Button
                        variant="primary"
                        onClick={handleApply}
                        disabled={busy || !preview || preview.summary.errors > 0}
                    >
                        Apply
                    </Button>
                </Modal.Footer>
            </Modal>
        </Container>
    );
}

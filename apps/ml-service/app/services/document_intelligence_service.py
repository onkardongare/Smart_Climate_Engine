import json
import math
import os
import re
import xml.etree.ElementTree as ET
from typing import Any, Dict, List, Optional, Set, Tuple
from pydantic import BaseModel, Field
MAX_GEOSPATIAL_SNIPPET_BYTES = 1_000_000
SUPPORTED_GEOMETRY_TYPES = {"Point", "LineString", "Polygon"}
class DocumentAnalysisRequest(BaseModel):
    filename: str
    original_name: str
    mime_type: Optional[str] = None
    size_bytes: int = 0
    region: Optional[str] = "PCMC Municipal Area"
    content_snippet: Optional[str] = None
class DocumentAnalysisResponse(BaseModel):
    document_type: str
    summary: str
    climate_indicators: Dict[str, Any] = Field(default_factory=dict)
    extracted_features: List[str] = Field(default_factory=list)
    spatial_metadata: Optional[Dict[str, Any]] = None
    rag_indexed: bool = False
    rag_source_id: Optional[str] = None
    ingestion_status: str = "complete"
    ingestion_error: Optional[str] = None
def _local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]
def _validate_coordinates(text: Optional[str], geometry_type: str) -> None:
    if not text or not text.strip():
        raise ValueError(f"{geometry_type} has no coordinates")
    for tuple_text in text.split():
        parts = tuple_text.split(",")
        if len(parts) not in (2, 3):
            raise ValueError(f"{geometry_type} has a malformed coordinate tuple")
        try:
            lon, lat = float(parts[0]), float(parts[1])
            altitude = float(parts[2]) if len(parts) == 3 else 0.0
        except ValueError as exc:
            raise ValueError(f"{geometry_type} has non-numeric coordinates") from exc
        if not all(math.isfinite(v) for v in (lon, lat, altitude)):
            raise ValueError(f"{geometry_type} has non-finite coordinates")
        if not -180 <= lon <= 180 or not -90 <= lat <= 90:
            raise ValueError(f"{geometry_type} coordinates are out of range")
def _parse_kml(snippet: str) -> Tuple[int, Set[str], Set[str]]:
    if len(snippet.encode("utf-8")) > MAX_GEOSPATIAL_SNIPPET_BYTES:
        raise ValueError("KML content exceeds the 1 MB parsing limit")
    if re.search(r"<!\s*(DOCTYPE|ENTITY)\b", snippet, re.IGNORECASE):
        raise ValueError("KML with a DOCTYPE or ENTITY declaration is not accepted")
    try:
        root = ET.fromstring(snippet)
    except ET.ParseError as exc:
        raise ValueError(f"malformed or truncated KML: {exc}") from exc
    if _local_name(root.tag) != "kml":
        raise ValueError("XML document is not KML")
    placemarks = [el for el in root.iter() if _local_name(el.tag) == "Placemark"]
    if not placemarks:
        raise ValueError("KML contains no Placemark features")
    geom_types: Set[str] = set()
    unsupported: Set[str] = set()
    for placemark in placemarks:
        geometries = [el for el in placemark.iter() if _local_name(el.tag) in SUPPORTED_GEOMETRY_TYPES | {"MultiGeometry", "Model", "Track", "MultiTrack"}]
        if not geometries:
            unsupported.add("missing geometry")
            continue
        for geometry in geometries:
            geom_type = _local_name(geometry.tag)
            if geom_type not in SUPPORTED_GEOMETRY_TYPES:
                unsupported.add(geom_type)
                continue
            coord_nodes = [el for el in geometry.iter() if _local_name(el.tag) == "coordinates"]
            if not coord_nodes:
                raise ValueError(f"{geom_type} has no coordinates")
            for node in coord_nodes:
                _validate_coordinates(node.text, geom_type)
            geom_types.add(geom_type)
    return len(placemarks), geom_types, unsupported
def _parse_geojson(snippet: str) -> Tuple[int, Set[str], Set[str]]:
    if len(snippet.encode("utf-8")) > MAX_GEOSPATIAL_SNIPPET_BYTES:
        raise ValueError("GeoJSON content exceeds the 1 MB parsing limit")
    try:
        parsed = json.loads(snippet)
    except (json.JSONDecodeError, ValueError) as exc:
        raise ValueError(f"malformed or truncated GeoJSON: {exc}") from exc
    if not isinstance(parsed, dict):
        raise ValueError("GeoJSON root must be an object")
    if parsed.get("type") == "FeatureCollection":
        features = parsed.get("features")
        if not isinstance(features, list) or not features:
            raise ValueError("GeoJSON FeatureCollection has no features")
    elif parsed.get("type") == "Feature":
        features = [parsed]
    else:
        raise ValueError("GeoJSON must be a Feature or FeatureCollection")
    geom_types: Set[str] = set()
    unsupported: Set[str] = set()
    for feature in features:
        if not isinstance(feature, dict) or feature.get("type") != "Feature":
            raise ValueError("GeoJSON feature is malformed")
        geometry = feature.get("geometry")
        if not isinstance(geometry, dict) or not geometry.get("type"):
            unsupported.add("missing geometry")
            continue
        geom_type = geometry["type"]
        if geom_type not in SUPPORTED_GEOMETRY_TYPES:
            unsupported.add(str(geom_type))
            continue
        if not geometry.get("coordinates"):
            raise ValueError(f"{geom_type} has no coordinates")
        geom_types.add(geom_type)
    return len(features), geom_types, unsupported
class DocumentIntelligenceService:
    def _index_in_rag(self, req: DocumentAnalysisRequest, resp: DocumentAnalysisResponse, snippet: str) -> DocumentAnalysisResponse:
        try:
            from .rag_pipeline import get_rag_pipeline
            parts = [f"Uploaded Document: {req.original_name}", f"Type: {resp.document_type}", f"Region: {req.region or 'PCMC Municipal Area'}", f"Summary: {resp.summary}"]
            if snippet and resp.document_type not in ("pdf_document", "spreadsheet"):
                printable = "".join(ch if ch.isprintable() or ch in "\n\t" else " " for ch in snippet)
                if len(printable.strip()) >= 30:
                    parts.append(f"Content Excerpt:\n{printable[:12000]}")
            rec = get_rag_pipeline().ingest_text(text="\n".join(parts), title=req.original_name, source_type="uploaded_document", url=f"upload://{req.original_name}", extra_metadata={"region": req.region or "PCMC Municipal Area", "document_type": resp.document_type}, source_key=f"upload:{req.original_name}")
            resp.rag_indexed = True
            resp.rag_source_id = rec.get("source_id")
        except Exception:
            resp.rag_indexed = False
        return resp
    def analyze_document(self, request: DocumentAnalysisRequest) -> DocumentAnalysisResponse:
        ext = os.path.splitext(request.original_name.lower())[1].lower()
        size_kb = request.size_bytes / 1024
        snippet = request.content_snippet or ""
        mime = (request.mime_type or "").lower()
        if ext in [".geojson", ".json", ".kml"] or "geo" in mime or "kml" in mime:
            resp = self._analyze_geospatial(request, snippet, size_kb, ext, mime)
        elif ext == ".csv" or "csv" in mime:
            resp = self._analyze_tabular_csv(request, snippet, size_kb)
        elif ext == ".pdf" or "pdf" in mime:
            resp = DocumentAnalysisResponse(document_type="pdf_document", summary=f"PDF document '{request.original_name}' ({size_kb:.1f} KB) registered for {request.region}.", climate_indicators={"size_kb": round(size_kb, 1)}, extracted_features=["Registered PDF Policy/DPR Document"])
        elif ext in [".xlsx", ".xls"] or "spreadsheet" in mime:
            resp = DocumentAnalysisResponse(document_type="spreadsheet", summary=f"Spreadsheet '{request.original_name}' ({size_kb:.1f} KB) registered for {request.region}.", climate_indicators={"size_kb": round(size_kb, 1)}, extracted_features=["Registered Tabular Workbook"])
        else:
            resp = DocumentAnalysisResponse(document_type="environmental_asset", summary=f"File '{request.original_name}' ({size_kb:.1f} KB) registered for {request.region}.", climate_indicators={"size_kb": round(size_kb, 1)}, extracted_features=["General Document Ingestion"])
        if resp.ingestion_status != "complete":
            return resp
        return self._index_in_rag(request, resp, snippet)
    def _analyze_geospatial(self, req: DocumentAnalysisRequest, snippet: str, size_kb: float, ext: str = "", mime: str = "") -> DocumentAnalysisResponse:
        is_kml = ext == ".kml" or "kml" in mime or snippet.lstrip().startswith("<")
        fmt = "KML" if is_kml else "GeoJSON"
        try:
            if not snippet.strip():
                raise ValueError(f"no {fmt} content was provided for ingestion")
            feature_count, geom_types, unsupported = _parse_kml(snippet) if is_kml else _parse_geojson(snippet)
        except ValueError as exc:
            return DocumentAnalysisResponse(document_type="geospatial_layers", summary=f"Spatial file '{req.original_name}' ({size_kb:.1f} KB) could not be ingested: {exc}.", climate_indicators={"feature_count": 0, "geometry_types": [], "format": fmt}, extracted_features=["Ingestion Failed"], spatial_metadata={"crs": "EPSG:4326", "features": 0, "geometry_types": [], "format": fmt}, ingestion_status="failed", ingestion_error=str(exc))
        status = "incomplete" if unsupported else "complete"
        error = f"unsupported geometry: {', '.join(sorted(unsupported))}" if unsupported else None
        geom_list = sorted(geom_types)
        summary = f"Spatial file '{req.original_name}' ({size_kb:.1f} KB): {feature_count} parsed features ({', '.join(geom_list) if geom_list else 'no supported geometry'})."
        if error:
            summary += f" Ingestion incomplete: {error}."
        return DocumentAnalysisResponse(document_type="geospatial_layers", summary=summary, climate_indicators={"feature_count": feature_count, "geometry_types": geom_list, "format": fmt}, extracted_features=[f"{feature_count} Spatial Features"], spatial_metadata={"crs": "EPSG:4326", "features": feature_count, "geometry_types": geom_list, "format": fmt, "unsupported_geometry_types": sorted(unsupported)}, ingestion_status=status, ingestion_error=error)
    def _analyze_tabular_csv(self, req: DocumentAnalysisRequest, snippet: str, size_kb: float) -> DocumentAnalysisResponse:
        headers: List[str] = []
        row_count = 0
        if snippet:
            lines = [line.strip() for line in snippet.split("\n") if line.strip()]
            if lines:
                headers = [h.strip() for h in lines[0].split(",")]
                row_count = max(0, len(lines) - 1)
        header_summary = ", ".join(headers[:6]) if headers else "No headers parsed"
        return DocumentAnalysisResponse(document_type="hydrological_telemetry", summary=f"CSV dataset '{req.original_name}' ({size_kb:.1f} KB): {row_count} sampled rows, columns: {header_summary}.", climate_indicators={"sampled_rows": row_count, "columns": headers}, extracted_features=[f"{len(headers)} Columns", f"{row_count} Sampled Rows"])



import importlib.util
import json
import pathlib
SERVICE = pathlib.Path(__file__).parents[1] / "app" / "services" / "document_intelligence_service.py"
spec = importlib.util.spec_from_file_location("document_intelligence_service", SERVICE)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
def analyze(name, snippet):
    req = module.DocumentAnalysisRequest(filename=name, original_name=name, size_bytes=len(snippet.encode()), content_snippet=snippet)
    return module.DocumentIntelligenceService().analyze_document(req)
def test_valid_kml_point_and_polygon_metadata_is_consistent():
    kml = '<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><Point><coordinates>73.8,18.5,0</coordinates></Point></Placemark><Placemark><Polygon><outerBoundaryIs><LinearRing><coordinates>73,18 74,18 74,19 73,18</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></Document></kml>'
    result = analyze("wards.kml", kml)
    assert result.ingestion_status == "complete"
    assert result.climate_indicators["feature_count"] == result.spatial_metadata["features"] == 2
    assert result.climate_indicators["geometry_types"] == result.spatial_metadata["geometry_types"] == ["Point", "Polygon"]
    assert result.spatial_metadata["format"] == "KML"
def test_malformed_and_truncated_kml_report_failure():
    for snippet in ("<kml><Placemark>", "not xml", '<kml><Document></Document></kml>'):
        result = analyze("bad.kml", snippet)
        assert result.ingestion_status == "failed"
        assert result.ingestion_error
        assert result.climate_indicators["feature_count"] == 0
def test_kml_doctype_entity_is_rejected():
    kml = '<!DOCTYPE kml [<!ENTITY x "y">]><kml><Placemark><Point><coordinates>73,18</coordinates></Point></Placemark></kml>'
    result = analyze("entity.kml", kml)
    assert result.ingestion_status == "failed"
    assert "DOCTYPE" in result.ingestion_error
def test_unsupported_kml_geometry_is_incomplete_not_success():
    kml = '<kml><Placemark><MultiGeometry><Point><coordinates>73,18</coordinates></Point></MultiGeometry></Placemark></kml>'
    result = analyze("multi.kml", kml)
    assert result.ingestion_status == "incomplete"
    assert "MultiGeometry" in result.ingestion_error
    assert result.rag_indexed is False
def test_valid_geojson_still_ingests():
    payload = {"type": "FeatureCollection", "features": [{"type": "Feature", "geometry": {"type": "Point", "coordinates": [73.8, 18.5]}, "properties": {}}]}
    result = analyze("wards.geojson", json.dumps(payload))
    assert result.ingestion_status == "complete"
    assert result.climate_indicators["feature_count"] == 1
    assert result.spatial_metadata["format"] == "GeoJSON"
def test_malformed_geojson_reports_failure():
    result = analyze("bad.geojson", '{"type": "FeatureCollection", "features": [')
    assert result.ingestion_status == "failed"
    assert result.ingestion_error

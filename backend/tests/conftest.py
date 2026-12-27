import os
import tempfile

# ``app.main`` creates folders under DATA_DIR when it is imported.
os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="geohorizon-test-"))

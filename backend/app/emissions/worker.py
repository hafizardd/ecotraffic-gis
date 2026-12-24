from app.core.celery_app import celery_app
from app.core.database import get_sync_db, get_sync_read_db
from app.emissions.service.reconciliation import reconcile
from app.live.dependencies import get_live_publisher


# Queued messages and the beat schedule refer to this name, not to the module path.
@celery_app.task(
    name="app.workers.segment_calculation_worker.recalculate_segment_emissions"
)
def recalculate_segment_emissions():
    return reconcile(get_sync_db, get_live_publisher(), open_read_db=get_sync_read_db)

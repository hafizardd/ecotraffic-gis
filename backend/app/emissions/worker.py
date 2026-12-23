from app.core.celery_app import celery_app
from app.emissions.dependencies import get_reconciliation_service


# Queued messages and the beat schedule refer to this name, not to the module path.
@celery_app.task(
    name="app.workers.segment_calculation_worker.recalculate_segment_emissions"
)
def recalculate_segment_emissions():
    return get_reconciliation_service().reconcile()

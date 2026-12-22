import { deliverDocReminder } from '~~/server/services/doc-reminders'
import { deliverTestPush } from '~~/server/utils/test-push-request'

export default defineEventHandler(event => deliverTestPush(event, deliverDocReminder))

import { deliverTodoDigest } from '~~/server/services/todo-digest'
import { deliverTestPush } from '~~/server/utils/test-push-request'

export default defineEventHandler(event => deliverTestPush(event, deliverTodoDigest))

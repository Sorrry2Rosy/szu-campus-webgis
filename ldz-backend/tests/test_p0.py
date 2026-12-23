import base64
from test_api import ApiTests


class P0Tests(ApiTests):
    async def test_priority_assignment_photo_and_visibility(self):
        first = {'username': 'photo_owner', 'password': 'test-only-password!'}
        second = {'username': 'other_inspector', 'password': 'test-only-password!'}
        headers = []
        ids = []
        for credentials in (first, second):
            registration = await self.client.post('/api/auth/register', json=credentials)
            ids.append(registration.json()['id'])
            login = await self.client.post('/api/auth/login', json=credentials)
            headers.append({'Authorization': 'Bearer ' + login.json()['access_token']})
        # Small marker-framed payload exercises storage and access control.
        jpeg = b"\xff\xd8\xff\xe0test\xff\xd9"
        payload = self.issue_data(priority='urgent', photo_jpeg=base64.b64encode(jpeg).decode())
        response = await self.client.post('/api/issues', json=payload, headers=headers[0])
        self.assertEqual(response.status_code, 201, response.text)
        issue = response.json()
        self.assertTrue(issue['has_photo'])
        self.assertEqual(issue['priority'], 'urgent')
        self.assertEqual(issue['assignee'], '')
        self.assertEqual(issue['status'], 'unassigned')
        path = f"/api/issues/{issue['id']}"
        photo = await self.client.get(path + '/photo', headers=headers[0])
        self.assertEqual(photo.content, jpeg)
        self.assertEqual((await self.client.get(path + '/photo', headers=headers[1])).status_code, 404)
        denied = await self.client.patch(path, json={'assignee_id':ids[1]}, headers=headers[0])
        self.assertEqual(denied.status_code, 403)
        assigned = await self.client.patch(path, json={'assignee_id':ids[1],'priority':'high','expected_status':'unassigned'})
        self.assertEqual(assigned.status_code, 200, assigned.text)
        self.assertEqual(assigned.json()['assignee'], second['username'])
        self.assertEqual(assigned.json()['status'], 'pending')
        stale = await self.client.patch(path, json={'assignee_id':ids[0],'expected_status':'unassigned'})
        self.assertEqual(stale.status_code,409,stale.text)
        self.assertEqual((await self.client.get(path)).json()['assignee_id'],ids[1])
        self.assertEqual(assigned.json()['priority'], 'high')
        self.assertTrue(assigned.json()['has_photo'])
        self.assertEqual((await self.client.get(path, headers=headers[0])).json()['assignee'], second['username'])
        withdrawn = await self.client.patch(path, json={'assignee_id':None})
        self.assertEqual(withdrawn.json()['status'], 'unassigned')
        skipped = await self.client.patch(path, json={'assignee_id':ids[1],'status':'processing'})
        self.assertEqual(skipped.status_code,409)
        self.assertEqual((await self.client.get(path)).json()['assignee'],'')
        self.assertEqual((await self.client.patch(path,json={'assignee_id':ids[1]})).json()['status'],'pending')
        self.assertEqual((await self.client.patch(path,json={'status':'processing'})).json()['status'],'processing')
        self.assertEqual((await self.client.patch(path,json={'assignee_id':None})).status_code,409)
        self.assertEqual((await self.client.patch(path,json={'status':'resolved','note':'维修完成'})).json()['status'],'resolved')
        self.assertEqual((await self.client.patch(path,json={'assignee_id':None})).status_code,409)
        invalid = await self.client.post('/api/issues', json=self.issue_data(photo_jpeg='not a jpeg'))
        self.assertEqual(invalid.status_code,422)
        self.assertEqual((await self.client.delete(path)).status_code,204)
        self.assertEqual((await self.client.get(path+'/photo')).status_code,404)


def load_tests(loader, tests, pattern):
    import unittest
    return unittest.TestSuite([P0Tests('test_priority_assignment_photo_and_visibility')])

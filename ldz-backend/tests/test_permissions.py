from test_api import ApiTests

class PermissionTests(ApiTests):
    async def account_headers(self, name):
        credentials = {'username':name,'password':'test-only-password!'}
        await self.client.post('/api/auth/register', json=credentials)
        response = await self.client.post('/api/auth/login', json=credentials)
        return {'Authorization':'Bearer ' + response.json()['access_token']}

    async def test_two_users_isolation_duplicate_and_admin(self):
        first = await self.account_headers('student_one')
        second = await self.account_headers('student_two')
        response = await self.client.post('/api/issues', json=self.issue_data(reporter_contact='reporter@example.invalid'), headers=first)
        self.assertEqual(response.status_code, 201, response.text)
        item = response.json(); path = '/api/issues/' + str(item['id'])
        self.assertEqual(item['reporter_contact'], 'reporter@example.invalid')
        self.assertEqual((await self.client.get('/api/issues',headers=second)).json(), [])
        for method in ('get','patch','delete'):
            kwargs = {'json':{'description':'other'}} if method == 'patch' else {}
            r = await getattr(self.client, method)(path, headers=second, **kwargs)
            self.assertEqual(r.status_code,404,r.text)
        r = await self.client.patch(path, headers=first, json={'status':'processing'})
        self.assertEqual(r.status_code,403)
        r = await self.client.patch(path, headers=first, json={'description':'my description'})
        self.assertEqual(r.status_code,200,r.text)
        self.assertEqual((await self.client.patch(path, headers=first, json={'reporter_contact':'changed@example.invalid'})).status_code,403)
        contact = await self.client.patch(path, json={'reporter_contact':'verified@example.invalid'})
        self.assertEqual(contact.json()['reporter_contact'],'verified@example.invalid')
        near = await self.client.get('/api/issues/nearby', params={'lng':item['longitude'],'lat':item['latitude'],'category':'light'},headers=second)
        self.assertEqual(near.json()['count'],1)
        self.assertEqual(near.json()['items'],[])
        denied = await self.client.post('/api/issues', json=self.issue_data(duplicate_confirmed=False),headers=second)
        self.assertEqual(denied.status_code,409)
        accepted = await self.client.post('/api/issues', json=self.issue_data(duplicate_confirmed=True),headers=second)
        self.assertEqual(accepted.status_code,201)
        self.assertEqual((await self.client.get('/api/stats/issues',headers=second)).json()['total'],0)
        for endpoint in ('zones', 'heatmap', 'timeline'):
            denied_stats = await self.client.get('/api/statistics/' + endpoint, headers=second)
            self.assertEqual(denied_stats.status_code, 403)

        workers = (await self.client.get('/api/workers')).json()
        worker_id = next(w['id'] for w in workers if w['username'] == 'student_two')
        assignment = await self.client.patch(path, json={'assignee_id':worker_id})
        self.assertEqual(assignment.json()['status'],'pending')
        self.assertEqual((await self.client.get('/api/issues',headers=first)).json(), [])
        self.assertEqual(len((await self.client.get('/api/issues?scope=reported',headers=first)).json()), 1)
        self.assertEqual((await self.client.get('/api/issues',headers=second)).json()[0]['id'], item['id'])
        self.assertEqual((await self.client.get(path,headers=second)).json()['reporter_contact'],'verified@example.invalid')
        self.assertEqual((await self.client.get('/api/workers',headers=second)).status_code,403)
        self.assertEqual((await self.client.patch(path,headers=first,json={'status':'processing'})).status_code,403)
        working = await self.client.patch(path,headers=second,json={'status':'processing'})
        self.assertEqual(working.status_code,200,working.text)
        self.assertEqual((await self.client.patch(path,headers=second,json={'status':'resolved'})).status_code,422)
        import base64
        jpeg = b'\xff\xd8\xff\xe0test\xff\xd9'
        completed = await self.client.patch(path,headers=second,json={'status':'resolved','note':'维修完成','completion_photo_jpeg':base64.b64encode(jpeg).decode()})
        self.assertEqual(completed.status_code,200,completed.text)
        self.assertTrue(completed.json()['has_completion_photo'])
        self.assertEqual((await self.client.get(path+'/completion-photo',headers=first)).content,jpeg)
        self.assertEqual((await self.client.get('/api/stats/issues',headers=second)).json()['total'],1)
        self.assertEqual((await self.client.delete(path,headers=first)).status_code,403)
        self.assertEqual((await self.client.delete(path)).status_code,204)

def load_tests(loader, tests, pattern):
    import unittest
    return unittest.TestSuite([PermissionTests('test_two_users_isolation_duplicate_and_admin')])

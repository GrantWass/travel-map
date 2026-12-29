# TODO:

### Map
- Bounding box search implementation (when we have more data)
- Include comments in the search??? (maybe idk)

### UI
- Mobile needs some work:
  - Sometimes the top controls don't show (search, profile, friends)
  - Need to zoom out on browser to see most content (it overflows horizonatlly?)
- Create more solid global styles for colors, fonts, shapes, etc.?
- Feed? shows new and trending activities
  - Add "Hometown" to user profile, to understand where to reccommend trips
- AI trip builder based on activites/lodges we have saved??

### UX
- Can't see collaborated trips on profile
- When in a collection, show activities/lodgings on map?

### Database
- Enable account deletion. Require email verification?

### Code
- Refactor when possible for readability
- Split up map store if possible? It's huge
- ^^^ same with trip_service.py

### Platform
- AWS: give the `laptop-research` user permission to update the server's settings. Until then `server/deploy.sh` ends with an AccessDenied error: new code still goes live, but changes to `server/.env` don't.
  - AWS console (as owner) > IAM > Users > laptop-research > Add permissions > Create inline policy
  - Allow `lambda:UpdateFunctionConfiguration` on `arn:aws:lambda:us-east-1:343218212240:function:travel-map-server`
- Plan editor invites use a copyable link. Recipients sign in and accept the invite to edit the plan.
- Automated SMS exists for friend invites via AWS SNS. Plan editor invites use the link flow.
- Supabase sends password-reset email. Add automated plan invite email later.
- Get a domain
- Better auth work
  - Email verification?
